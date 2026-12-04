/** Re-seed the original 4 preboarding demo candidates in tenant_3boxes-hrms-demo
 *  (state as observed before E2E mutations):
 *   Priya  — 0/6 docs pending (all pending), accepted offer (QA Engineer)
 *   Chitra — 0/2 docs pending
 *   Amit   — 0/3 docs (2 submitted, 1 pending)
 *   Bharat — 2/2 docs approved
 *  Idempotent: upserts by email. */
import fs from 'fs';
import pg from 'pg';
const src = fs.readFileSync('/home/z/my-project/scripts/seed-demo-candidates.mjs', 'utf8');
const conf = { host: src.match(/HOST = '([^']+)'/)[1], user: src.match(/USER = '([^']+)'/)[1], password: src.match(/PASS = '([^']+)'/)[1], database: 'tenant_3boxes-hrms-demo', ssl: { rejectUnauthorized: false } };
const c = new pg.Client(conf);
await c.connect();

const TENANT_ID = 'cmrmxegjy000604jv9ntgcshh';
const JOINDATE = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);

const CANDS = [
  { id: 'e2e-pb-priya', name: 'E2E Priya Sharma', email: 'e2e-priya@e2etest.dev', title: 'QA Engineer', docs: 'six_pending' },
  { id: 'e2e-pb-chitra', name: 'E2E Chitra Nair', email: 'e2e-chitra@e2etest.dev', title: 'HR Executive', docs: 'two_pending' },
  { id: 'e2e-pb-amit', name: 'E2E Amit Kumar', email: 'e2e-amit@e2etest.dev', title: 'Support Engineer', docs: 'amit' },
  { id: 'e2e-pb-bharat', name: 'E2E Bharat Rao', email: 'e2e-bharat@e2etest.dev', title: 'Backend Engineer', docs: 'bharat_approved' },
];

const DOC_SETS = {
  six_pending: [
    ['aadhaar', 'Aadhaar Card'], ['pan', 'PAN Card'], ['education_cert', 'Educational Certificate'],
    ['experience_letter', 'Previous Employment Experience Letter'], ['bank_proof', 'Bank Account Proof'], ['address_proof', 'Address Proof'],
  ],
  two_pending: [['aadhaar', 'Aadhaar Card'], ['pan', 'PAN Card']],
  amit: [['aadhaar', 'Aadhaar Card', 'submitted'], ['pan', 'PAN Card', 'submitted'], ['education_cert', 'Educational Certificate', 'pending']],
  bharat_approved: [['aadhaar', 'Aadhaar Card', 'approved'], ['pan', 'PAN Card', 'approved']],
};

for (const p of CANDS) {
  const existing = await c.query(`SELECT id FROM "PreboardingCandidate" WHERE "candidateEmail"=$1`, [p.email]);
  if (existing.rows.length) {
    console.log('already exists:', p.email);
    continue;
  }
  await c.query(
    `INSERT INTO "PreboardingCandidate"
       ("id","candidateName","candidateEmail","jobTitle","employmentType","ctc","currency","joiningDate","startDate",
        "onboardingStatus","status","backgroundCheckStatus","createdAt","updatedAt")
     VALUES ($1,$2,$3,$4,'full-time',900000,'INR',$5,$5,'bgv_pending','document_collection','pending',NOW(),NOW())`,
    [p.id, p.name, p.email, p.title, JOINDATE],
  );
  for (const [type, label, status] of DOC_SETS[p.docs]) {
    await c.query(
      `INSERT INTO "OnboardingDocument" ("id","preboardingCandidateId","candidateEmail","documentType","documentLabel","required","status","fileName","createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,$5,true,$6,$7,NOW(),NOW())`,
      [`e2e-doc-${p.id.slice(-6)}-${type}`, p.id, p.email, type, label, status || 'pending', (status === 'submitted' || status === 'approved') ? `${type}.pdf` : null],
    );
  }
  console.log('seeded:', p.email, p.docs);
}

// Accepted offer for Priya (To Invite → actually she has a pb record; the offer
// backs her invitation + the initiation row)
const candRow = await c.query(`SELECT id FROM "Candidate" WHERE "email"='e2e-priya@e2etest.dev'`);
let candId = candRow.rows[0]?.id;
if (!candId) {
  candId = 'cand-e2e-priya';
  await c.query(
    `INSERT INTO "Candidate" ("id","tenantId","firstName","lastName","email","currentJobTitle","status","createdAt","updatedAt")
     VALUES ($1,$2,'E2E','Priya Sharma','e2e-priya@e2etest.dev','QA Engineer','active',NOW(),NOW())`,
    [candId, TENANT_ID],
  );
}
const offerRow = await c.query(`SELECT id FROM "Offer" WHERE "candidateEmail"='e2e-priya@e2etest.dev'`);
if (!offerRow.rows.length) {
  await c.query(
    `INSERT INTO "Offer" ("id","candidateId","candidateName","candidateEmail","position","department","offeredSalary","offeredCurrency","joiningDate","probationPeriod","status","respondedAt","createdAt","updatedAt")
     VALUES ('off-e2e-priya',$1,'E2E Priya Sharma','e2e-priya@e2etest.dev','QA Engineer','Engineering',900000,'INR',$2,90,'accepted',NOW(),NOW(),NOW())`,
    [candId, JOINDATE],
  );
  console.log('seeded offer for priya');
}
await c.query(`UPDATE "PreboardingCandidate" SET "offerId"='off-e2e-priya', "updatedAt"=NOW() WHERE "candidateEmail"='e2e-priya@e2etest.dev'`);

const iniRow = await c.query(`SELECT id FROM "PreboardingInitiation" WHERE "candidateEmail"='e2e-priya@e2etest.dev' AND "status"='invited'`);
if (!iniRow.rows.length) {
  await c.query(
    `INSERT INTO "PreboardingInitiation" ("id","offerId","candidateName","candidateEmail","jobTitle","hrDetails","checklist","communication","status","createdAt","updatedAt")
     VALUES ('pin-e2e-priya','off-e2e-priya','E2E Priya Sharma','e2e-priya@e2etest.dev','QA Engineer','{}','{}','{}','invited',NOW(),NOW())`,
  ).catch(async (e) => {
    console.log('initiation insert skipped:', e.message);
  });
  console.log('seeded invited initiation for priya');
}
await c.query(`UPDATE "PreboardingInitiation" SET "preboardingCandidateId"='e2e-pb-priya', "updatedAt"=NOW() WHERE "id"='pin-e2e-priya'`);

const fin = await c.query(`SELECT "candidateEmail", "onboardingStatus", "backgroundCheckStatus", ("employeeId" IS NOT NULL) AS hired FROM "PreboardingCandidate" WHERE "candidateEmail" LIKE 'e2e-%' ORDER BY "candidateEmail"`);
console.log('--- SEEDED STATE ---');
for (const r of fin.rows) console.log(JSON.stringify(r));
await c.end();
console.log('SEED DONE');
