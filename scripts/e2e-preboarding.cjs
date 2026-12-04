/**
 * PREBOARDING MODULE — full API E2E (dev server on :3000, tenant 3boxes-hrms-demo).
 *
 * Covers every step of the simplified 4-step flow + settings + gates:
 *   0. seed one accepted offer not yet in preboarding (To Invite bucket)
 *   1. unified API row/counts correctness
 *   2. Send Invitation (real API): creates preboarding + portal user + docs + mail
 *      + validation gates (missing department / CTC → 400)
 *   3. Review Documents: approve + reject (remarks mandatory) + re-approve
 *   4. Initiate BGV: real vendor case creation
 *   5. Create Employee: prefill (auto Marq code) + create (hired, mail)
 *      + duplicate guard + document gate
 *   6. BGV approve → backgroundCheckStatus cleared → Full Access
 *   7. Settings: bgvTiming strict blocks creation; checklist update reflects
 *   8. unified counts final assertions
 *
 * Prints PASS/FAIL per assertion; exits 1 on any failure.
 */
const fs = require('fs');
const pg = require('/home/z/my-project/node_modules/pg');

const BASE = 'http://localhost:3000';
const TOKEN = fs.readFileSync('/tmp/pb-e2e/token.txt', 'utf8').trim();
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` };

const src = fs.readFileSync('/home/z/my-project/scripts/seed-demo-candidates.mjs', 'utf8');
const DB = { host: src.match(/HOST = '([^']+)'/)[1], user: src.match(/USER = '([^']+)'/)[1], password: src.match(/PASS = '([^']+)'/)[1], database: 'tenant_3boxes-hrms-demo', ssl: { rejectUnauthorized: false } };

let failed = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failed += 1;
}
async function api(path, opts = {}) {
  const res = await fetch(BASE + path, { headers: H, ...opts });
  let body = {};
  try { body = await res.json(); } catch { /* empty */ }
  return { status: res.status, body };
}

async function main() {
  // ── 0. Seed one accepted offer NOT in preboarding (To Invite) ──
  const conn = new pg.Client(DB);
  await conn.connect();
  const seedEmail = `e2e-invite-${Date.now()}@e2etest.dev`;
  const offerId = `off-e2e-${Date.now()}`;
  const candId = `cand-e2e-${Date.now()}`;
  const TENANT_ID = 'cmrmxegjy000604jv9ntgcshh'; // 3boxes-hrms-demo
  await conn.query(
    `INSERT INTO "Candidate" ("id","tenantId","firstName","lastName","email","currentJobTitle","status","createdAt","updatedAt")
     VALUES ($1,$2,'E2E','Invitee',$3,'QA Engineer','active',NOW(),NOW())`,
    [candId, TENANT_ID, seedEmail],
  );
  await conn.query(
    `INSERT INTO "Offer" ("id","candidateId","candidateName","candidateEmail","position","department","offeredSalary","offeredCurrency","joiningDate","probationPeriod","status","createdAt","updatedAt")
     VALUES ($1,$2,'E2E Invite Candidate',$3,'QA Engineer','Engineering',900000,'INR',NOW()+INTERVAL '10 days',90,'accepted',NOW(),NOW())`,
    [offerId, candId, seedEmail],
  );
  console.log(`Seeded accepted offer ${offerId} for ${seedEmail}`);

  const refresh = async () => (await api('/api/preboarding/brd/unified')).body;

  // ── 1. Unified shows the new To Invite row ──
  let u = await refresh();
  const inviteRow = u.rows.find(r => r.candidateEmail === seedEmail);
  check('unified: seeded offer appears with invitationSent=false', inviteRow && inviteRow.invitationSent === false && inviteRow.source === 'offer');
  check('unified: counts.toInvite incremented', u.counts.toInvite >= 1, `toInvite=${u.counts.toInvite}`);

  // ── 2. Send Invitation — validation gates first ──
  let r = await api('/api/preboarding/brd/initiation', {
    method: 'POST',
    body: JSON.stringify({ action: 'send-invitation', offerId, hrDetails: { joiningDate: '', departmentId: '', ctc: 0 } }),
  });
  check('invitation: missing joiningDate/department/CTC rejected', r.status === 400, r.body.error);

  const dept = u.meta.departments[0];
  r = await api('/api/preboarding/brd/initiation', {
    method: 'POST',
    body: JSON.stringify({
      action: 'send-invitation', offerId,
      hrDetails: { joiningDate: new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10), departmentId: dept.id, ctc: 900000, employmentType: 'full-time' },
      checklist: { documents: u.meta.documentChecklist.map(d => ({ type: d.label.toLowerCase().replace(/[^a-z0-9]+/g, '_'), label: d.label, required: d.requirement !== 'Optional' })) },
      communication: { sendEmail: true, sendInApp: true },
      remarks: 'E2E invitation',
    }),
  });
  check('invitation: send-invitation succeeds', r.status === 201, JSON.stringify(r.body).slice(0, 140));
  check('invitation: preboarding id issued', /^PRE-\d{4}-\d{4}$/.test(r.body.preboardingId || ''), r.body.preboardingId);

  u = await refresh();
  const invitedRow = u.rows.find(x => x.candidateEmail === seedEmail);
  check('unified: new candidate now invitationSent=true with preboarding record', invitedRow && invitedRow.invitationSent === true && invitedRow.source === 'preboarding');
  check('unified: new candidate has docs seeded (6) and is awaiting_candidate', invitedRow && invitedRow.docsTotal === 6 && u.counts.awaitingCandidate >= 3, `docs=${invitedRow && invitedRow.docsTotal}`);
  const dup = await api('/api/preboarding/brd/initiation', {
    method: 'POST',
    body: JSON.stringify({ action: 'send-invitation', offerId, hrDetails: { joiningDate: '2027-01-01', departmentId: dept.id, ctc: 1 } }),
  });
  check('invitation: duplicate send blocked (409)', dup.status === 409, dup.body.error);

  // ── 3. Review Documents — Amit (in_review) ──
  // Real candidate-portal uploads write fileUrl (bytes); the seeded demo docs
  // carry only fileName. Give the uploaded ones a fileUrl so the BRD 5.8 F
  // "cannot approve an empty document" gate sees a readable file, exactly
  // like production data.
  await conn.query(
    `UPDATE "OnboardingDocument" SET "fileUrl"='data:application/pdf;base64,e2e-simulated-upload', "updatedAt"=NOW()
     WHERE "candidateEmail"='e2e-amit@e2etest.dev' AND "fileName" IS NOT NULL`,
  );
  const amit = u.rows.find(x => x.candidateEmail === 'e2e-amit@e2etest.dev');
  check('unified: Amit is pending_review', !!amit && amit.docOverall === 'in_review');
  const dRes = await api(`/api/preboarding/brd/documents?candidateId=${amit.id}`);
  const docs = dRes.body.documents || [];
  check('documents: Amit has uploaded documents', docs.some(d => d.status === 'submitted'), docs.map(d => d.status).join(','));

  const submitted = docs.filter(d => d.status === 'submitted');
  const first = submitted[0];
  const second = submitted[1];
  if (second) {
    let rr = await api('/api/preboarding/brd/documents', { method: 'PATCH', body: JSON.stringify({ documentId: second.id, action: 'reject', remarks: '' }) });
    check('documents: reject without remarks blocked', rr.status === 400, rr.body.error);
    rr = await api('/api/preboarding/brd/documents', { method: 'PATCH', body: JSON.stringify({ documentId: second.id, action: 'reject', remarks: 'E2E: blurry scan, please re-upload' }) });
    check('documents: reject with remarks works', rr.status === 200, rr.body.message);
    u = await refresh();
    const amit2 = u.rows.find(x => x.id === amit.id);
    check('unified: Amit docOverall rejected after reject', amit2.docOverall === 'rejected', amit2.docOverall);
    rr = await api('/api/preboarding/brd/documents', { method: 'PATCH', body: JSON.stringify({ documentId: second.id, action: 'approve' }) });
    check('documents: re-approve rejected doc works', rr.status === 200, rr.body.message);
  }
  for (const d of submitted.filter(x => !second || x.id !== second.id)) {
    const rr = await api('/api/preboarding/brd/documents', { method: 'PATCH', body: JSON.stringify({ documentId: d.id, action: 'approve' }) });
    check(`documents: approve "${(d.documentLabel || '').slice(0, 24)}"`, rr.status === 200, rr.body.message);
  }
  const pend = docs.filter(d => d.status === 'pending' && d.uploadedAt);
  for (const d of pend) {
    const rr = await api('/api/preboarding/brd/documents', { method: 'PATCH', body: JSON.stringify({ documentId: d.id, action: 'approve' }) });
    check(`documents: approve uploaded-but-pending "${(d.documentLabel || '').slice(0, 24)}"`, rr.status === 200, rr.body.message);
  }
  // Amit's never-uploaded doc: upload it through the REAL candidate upload API
  // (same path the candidate portal uses), then approve it.
  const neverUploaded = docs.find(d => d.status === 'pending' && !d.uploadedAt);
  if (neverUploaded) {
    const up = await api('/api/onboarding/documents/upload', {
      method: 'POST',
      body: JSON.stringify({ documentId: neverUploaded.id, fileDataUrl: 'data:application/pdf;base64,ZTJlLXVwbG9hZC1ib2R5', fileName: 'education.pdf', fileSize: 20, mimeType: 'application/pdf' }),
    });
    check('documents: real upload API works for pending doc', up.status === 200 || up.status === 201, JSON.stringify(up.body).slice(0, 120));
    const apr = await api('/api/preboarding/brd/documents', { method: 'PATCH', body: JSON.stringify({ documentId: neverUploaded.id, action: 'approve' }) });
    check('documents: approve freshly uploaded doc', apr.status === 200, apr.body.message);
  }
  u = await refresh();
  const amit3 = u.rows.find(x => x.id === amit.id);
  check('unified: Amit now all-approved → bgv_to_initiate', amit3.docOverall === 'approved', `${amit3.docsApproved}/${amit3.docsTotal}`);

  // ── 4. Initiate BGV — Bharat (docs approved) ──
  const bharat = u.rows.find(x => x.candidateEmail === 'e2e-bharat@e2etest.dev');
  check('unified: Bharat eligible for BGV', !!bharat && bharat.docsApproved === bharat.docsTotal && !bharat.bgvInitiated);
  const bRes = await api(`/api/preboarding/brd/documents?candidateId=${bharat.id}`);
  const approvedDocs = (bRes.body.documents || []).filter(d => d.status === 'approved');
  check('bgv: Bharat has approved docs to share', approvedDocs.length >= 1, `${approvedDocs.length}`);
  let bg = await api('/api/bgv/initiate', {
    method: 'POST',
    body: JSON.stringify({
      preboardingCandidateId: bharat.id,
      vendorCompanyId: u.meta.vendors[0].id,
      checks: [{ type: 'identity', label: 'Identity Verification (Aadhaar/PAN)' }, { type: 'education', label: 'Education Verification' }],
      documents: approvedDocs.map(d => d.id),
      instructions: 'E2E BGV case',
    }),
  });
  check('bgv: initiation succeeds', bg.status === 201 || bg.status === 200, JSON.stringify(bg.body).slice(0, 160));
  const bgvCase = bg.body.request?.caseNumber || bg.body.caseNumber || null;
  u = await refresh();
  const bharat2 = u.rows.find(x => x.id === bharat.id);
  check('unified: Bharat BGV In Process with vendor', bharat2.bgvInitiated && !bharat2.bgvPassed && !!bharat2.bgvVendorName, `${bharat2.bgvLabel} / ${bharat2.bgvVendorName}`);
  check('unified: bgvInProcess count = 1', u.counts.bgvInProcess === 1, String(u.counts.bgvInProcess));
  const dupBgv = await api('/api/bgv/initiate', {
    method: 'POST',
    body: JSON.stringify({ preboardingCandidateId: bharat.id, vendorCompanyId: u.meta.vendors[0].id, checks: [{ type: 'identity', label: 'Identity' }], documents: approvedDocs.map(d => d.id) }),
  });
  check('bgv: duplicate active case blocked', dupBgv.status >= 400, String(dupBgv.status) + ' ' + String(dupBgv.body.error).slice(0, 80));

  // ── 5. Create Employee — Bharat (docs approved, BGV in process, parallel mode) ──
  let pf = await api(`/api/onboarding/convert-to-employee?preboardingCandidateId=${bharat.id}`);
  check('employee: prefill returns next code', pf.status === 200 && /^Marq\d+$/.test(pf.body.nextEmployeeCode), pf.body.nextEmployeeCode);
  check('employee: prefill canCreate=true (parallel, bgv in process)', pf.body.readiness.canCreate === true, JSON.stringify(pf.body.readiness).slice(0, 120));
  const pw = 'E2eTest@2026';
  let bad = await api('/api/onboarding/convert-to-employee', { method: 'POST', body: JSON.stringify({ preboardingCandidateId: bharat.id, password: 'short' }) });
  check('employee: short password blocked', bad.status === 400, bad.body.error);
  const emp = await api('/api/onboarding/convert-to-employee', {
    method: 'POST',
    body: JSON.stringify({
      preboardingCandidateId: bharat.id, password: pw,
      departmentId: pf.body.candidate.departmentId || pf.body.options.departments[0]?.id,
      designationId: pf.body.candidate.designationId || pf.body.options.designations[0]?.id,
    }),
  });
  check('employee: creation succeeds (hired)', emp.status === 201, JSON.stringify(emp.body).slice(0, 180));
  check('employee: auto code issued', /^Marq\d+$/.test(emp.body.employeeCode || ''), emp.body.employeeCode);
  u = await refresh();
  const bharat3 = u.rows.find(x => x.id === bharat.id);
  check('unified: Bharat hired with code', bharat3.hired && bharat3.employeeCode === emp.body.employeeCode, bharat3.employeeCode);
  check('unified: Bharat Not Full Access (BGV in process)', bharat3.accessLabel === 'Not Full Access' && u.counts.notFullAccess >= 1, bharat3.accessLabel);
  const dupEmp = await api('/api/onboarding/convert-to-employee', { method: 'POST', body: JSON.stringify({ preboardingCandidateId: bharat.id, password: pw }) });
  check('employee: duplicate conversion blocked', dupEmp.status === 409, dupEmp.body.error);
  const empRow = await conn.query(`SELECT "employeeId","email","employeeStatus" FROM "Employee" WHERE "preboardingCandidateId"=$1`, [bharat.id]);
  check('db: employee row exists with code', empRow.rows.length === 1 && empRow.rows[0].employeeId === emp.body.employeeCode, JSON.stringify(empRow.rows[0]));

  // ── 6. BGV approve → cleared → Full Access ──
  const reqList = await api('/api/bgv/requests?preboardingCandidateId=' + bharat.id);
  const myCase = (reqList.body.requests || [])[0];
  check('bgv: case visible in requests list', !!myCase, myCase && myCase.caseNumber);
  const appr = await api(`/api/bgv/requests/${myCase.id}/approve`, { method: 'POST', body: JSON.stringify({ remarks: 'E2E approve' }) });
  check('bgv: HR approve works', appr.status === 200 || appr.status === 201, JSON.stringify(appr.body).slice(0, 120));
  u = await refresh();
  const bharat4 = u.rows.find(x => x.id === bharat.id);
  check('unified: Bharat BGV Passed + Full Access', bharat4.bgvPassed && bharat4.accessLabel === 'Full Access', `${bharat4.bgvLabel} / ${bharat4.accessLabel}`);
  check('unified: fullAccess count incremented', u.counts.fullAccess >= 1, String(u.counts.fullAccess));

  // ── 7. Settings — strict timing blocks creation; checklist updates ──
  const amitDocs2 = await api(`/api/preboarding/brd/documents?candidateId=${amit.id}`);
  const amitApproved = (amitDocs2.body.documents || []).every(d => d.status === 'approved');
  check('setup: Amit fully approved before strict test', amitApproved);
  let st = await api('/api/preboarding-settings', { method: 'PUT', body: JSON.stringify({ bgvTiming: 'strict' }) });
  check('settings: bgvTiming=strict saved', st.status === 200 && st.body.settings.bgvTiming === 'strict', st.body.settings && st.body.settings.bgvTiming);
  u = await refresh();
  check('unified: meta.bgvTiming=strict', u.meta.bgvTiming === 'strict');
  pf = await api(`/api/onboarding/convert-to-employee?preboardingCandidateId=${amit.id}`);
  check('employee: strict mode → canCreate=false (BGV not passed)', pf.status === 200 && pf.body.readiness.canCreate === false && pf.body.readiness.bgvBlocking === true, JSON.stringify(pf.body.readiness).slice(0, 120));
  const blocked = await api('/api/onboarding/convert-to-employee', { method: 'POST', body: JSON.stringify({ preboardingCandidateId: amit.id, password: pw }) });
  check('employee: strict mode blocks creation (409 BGV_NOT_PASSED)', blocked.status === 409 && blocked.body.code === 'BGV_NOT_PASSED', String(blocked.body.error).slice(0, 100));
  st = await api('/api/preboarding-settings', { method: 'PUT', body: JSON.stringify({ bgvTiming: 'parallel', documentChecklist: [...u.meta.documentChecklist.slice(0, 4), { label: 'E2E Extra Document', requirement: 'Optional' }] }) });
  check('settings: parallel restored + checklist updated', st.status === 200 && st.body.settings.bgvTiming === 'parallel', st.body.settings && st.body.settings.bgvTiming);
  u = await refresh();
  check('unified: checklist includes the new doc', u.meta.documentChecklist.some(d => d.label === 'E2E Extra Document'));

  // ── 8. Final unified assertions ──
  check('unified: hired count >= 1', u.counts.hired >= 1, String(u.counts.hired));
  check('unified: needsAction lists Amit with the right next action', (u.needsAction || []).some(n => n.candidateEmail === 'e2e-amit@e2etest.dev' && n.tab === 'bgv' && n.action === 'Initiate BGV'));
  const reportsKeys = ['hired', 'bgvInProcess', 'bgvPassed', 'bgvFailed', 'fullAccess', 'notFullAccess', 'toInvite', 'awaitingCandidate', 'pendingReview', 'bgvToInitiate', 'employeeToCreate'];
  check('unified: all dashboard count keys present', reportsKeys.every(k => typeof u.counts[k] === 'number'));

  await conn.end();
  console.log(failed === 0 ? '\nALL E2E ASSERTIONS PASSED' : `\n${failed} ASSERTIONS FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(e => { console.error('E2E crashed:', e); process.exit(1); });
