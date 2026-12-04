/** Reset tenant_3boxes-hrms-demo to the pre-E2E state:
 *  - removes E2E-created employees/BGV cases/invited candidates/offers
 *  - restores Bharat (docs approved, BGV pending, no hire) and Amit docs
 *  - keeps the 4 original preboarding candidates */
import fs from 'fs';
import pg from 'pg';
const src = fs.readFileSync('/home/z/my-project/scripts/seed-demo-candidates.mjs', 'utf8');
const conf = { host: src.match(/HOST = '([^']+)'/)[1], user: src.match(/USER = '([^']+)'/)[1], password: src.match(/PASS = '([^']+)'/)[1], database: 'tenant_3boxes-hrms-demo', ssl: { rejectUnauthorized: false } };
const c = new pg.Client(conf);
await c.connect();

// 1. Employees created by E2E (tenant had no Marq% employees originally)
const emps = await c.query(`SELECT id, "employeeId", "userId" FROM "Employee" WHERE "employeeId" LIKE 'Marq%' OR "preboardingCandidateId" LIKE 'e2e-pb-%' OR "preboardingCandidateId" LIKE 'pb-%'`);
for (const e of emps.rows) {
  await c.query(`DELETE FROM "Qualification" WHERE "employeeId"=$1`, [e.id]);
  await c.query(`DELETE FROM "EmployeeSkill" WHERE "employeeId"=$1`, [e.id]);
  if (e.userId) await c.query(`DELETE FROM "User" WHERE id=$1 AND email LIKE 'e2e-%'`, [e.userId]).catch(() => {});
  console.log('deleted employee', e.employeeId);
}
await c.query(`DELETE FROM "Employee" WHERE "employeeId" LIKE 'Marq%' OR "preboardingCandidateId" LIKE 'e2e-pb-%' OR "preboardingCandidateId" LIKE 'pb-%'`);

// 2. BGV cases for e2e candidates (children first)
const bgvs = await c.query(`SELECT id, "caseNumber" FROM "BgvRequest" WHERE "candidateEmail" LIKE 'e2e-%'`);
for (const b of bgvs.rows) {
  await c.query(`DELETE FROM "BgvCheck" WHERE "bgvRequestId"=$1`, [b.id]);
  for (const t of ['BgvReport', 'BgvRequestDocument', 'BgvDocShare', 'BgvEvidence']) {
    await c.query(`DELETE FROM "${t}" WHERE "bgvRequestId"=$1`, [b.id]).catch(() => {});
  }
  console.log('deleted bgv case', b.caseNumber);
}
await c.query(`DELETE FROM "BgvRequest" WHERE "candidateEmail" LIKE 'e2e-%'`);

// 3. Reset ALL e2e preboarding rows to base state (no hires, BGV pending)
await c.query(`UPDATE "PreboardingCandidate" SET "employeeId"=NULL, "onboardingStatus"='bgv_pending', "status"='document_collection',
  "preboardingStage"=NULL, "activatedAt"=NULL, "accountProvisioned"=FALSE, "companyEmail"=NULL,
  "backgroundCheckStatus"='pending', "readyToJoinAt"=NULL, "updatedAt"=NOW() WHERE "candidateEmail" LIKE 'e2e-%' AND "candidateEmail" NOT LIKE 'e2e-invite-%'`);

// 4. Reset Amit docs (2 submitted, 1 pending; no reviews, no bytes)
await c.query(`UPDATE "OnboardingDocument" SET "status"='submitted', "reviewNotes"=NULL, "reviewedById"=NULL, "reviewedAt"=NULL,
  "fileUrl"=NULL, "updatedAt"=NOW() WHERE "candidateEmail"='e2e-amit@e2etest.dev' AND "documentLabel" IN ('Aadhaar Card','PAN Card')`);
await c.query(`UPDATE "OnboardingDocument" SET "status"='pending', "fileUrl"=NULL, "fileName"=NULL, "uploadedAt"=NULL, "updatedAt"=NOW()
  WHERE "candidateEmail"='e2e-amit@e2etest.dev' AND "documentLabel"='Educational Certificate'`);

// 5. Delete E2E-invited preboarding candidates (invite-% only!) + their rows
await c.query(`DELETE FROM "OnboardingDocument" WHERE "candidateEmail" LIKE 'e2e-invite-%'`);
await c.query(`DELETE FROM "PreboardingInitiation" WHERE "candidateEmail" LIKE 'e2e-invite-%'`);
await c.query(`DELETE FROM "PreboardingCandidate" WHERE "candidateEmail" LIKE 'e2e-invite-%'`);
await c.query(`DELETE FROM "CandidatePortalUser" WHERE "candidateEmail" LIKE 'e2e-invite-%'`);
await c.query(`DELETE FROM "CandidateMessage" WHERE "candidateEmail" LIKE 'e2e-invite-%'`);
await c.query(`DELETE FROM "Offer" WHERE "candidateEmail" LIKE 'e2e-invite-%'`);
await c.query(`DELETE FROM "Candidate" WHERE "email" LIKE 'e2e-invite-%'`);

// 6. JobApplication status back to preboarding for the 4 originals
await c.query(`UPDATE "JobApplication" SET "status"='preboarding', "updatedAt"=NOW() WHERE "candidateEmail" IN ('e2e-priya@e2etest.dev','e2e-chitra@e2etest.dev','e2e-amit@e2etest.dev','e2e-bharat@e2etest.dev')`);

// 7. Settings cleanup
await c.query(`DELETE FROM "Setting" WHERE "category"='preboarding' AND "key"='bgvTiming'`);
await c.query(`DELETE FROM "Setting" WHERE "category"='preboarding' AND "key"='documentChecklist' AND "value" LIKE '%E2E Extra Document%'`).catch(() => {});

const fin = await c.query(`SELECT p."candidateEmail", p."onboardingStatus", p."backgroundCheckStatus", (p."employeeId" IS NOT NULL) AS hired,
  (SELECT COUNT(*)::int FROM "OnboardingDocument" d WHERE d."preboardingCandidateId"=p.id) AS docs,
  (SELECT COUNT(*)::int FROM "OnboardingDocument" d WHERE d."preboardingCandidateId"=p.id AND d.status='approved') AS approved
  FROM "PreboardingCandidate" p WHERE "candidateEmail" LIKE 'e2e-%' ORDER BY "candidateEmail"`);
console.log('--- STATE ---');
for (const r of fin.rows) console.log(JSON.stringify(r));
await c.end();
console.log('RESET DONE');
