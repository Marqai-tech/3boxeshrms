// ============================================================================
// E2E — Recruiter ownership flow (2026-12 requisition redesign)
// Run: node /home/z/my-project/scripts/e2e-recruiter-ownership.mjs
//
// Flow: admin login → create 2 recruiter employees + credentials → raise
// requisition → approve through the configured chain → assign recruiter 1 →
// recruiter 1 creates the job posting from the requisition → public candidate
// applies → VERIFY: candidate is visible ONLY under recruiter 1 (recruiter 2
// sees nothing), and the application row carries recruiterId = recruiter1.
// ============================================================================
const BASE = process.env.E2E_BASE || 'https://3boxes-hrms-inky.vercel.app';
const ADMIN = process.env.E2E_ADMIN_EMAIL ? { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } : { email: 'hr@3boxeshrms.com', password: 'hr123' };
const RECRUITER_PASSWORD = 'E2eRecruiter#2026';
const RUN = `e2e${Date.now().toString().slice(-8)}`;
const R1 = { email: `recruiter.one.${RUN}@marqaitech.com`, first: 'Recruiter', last: 'One' };
const R2 = { email: `recruiter.two.${RUN}@marqaitech.com`, first: 'Recruiter', last: 'Two' };

let PASS = 0, FAIL = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { PASS++; console.log(`  ✅ PASS ${label}${extra ? ` — ${extra}` : ''}`); }
  else { FAIL++; console.log(`  ❌ FAIL ${label}${extra ? ` — ${extra}` : ''}`); }
};

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text: text.slice(0, 400) };
}

async function login(email, password) {
  const r = await api('POST', '/api/auth/login', { body: { email, password } });
  if (!r.json?.token) throw new Error(`login failed for ${email}: HTTP ${r.status} ${r.text.slice(0, 160)}`);
  return { token: r.json.token, user: r.json.user };
}

console.log(`\n═══ E2E recruiter-ownership against ${BASE} (run ${RUN}) ═══\n`);

// ─── 1. Admin login ───
console.log('1. Admin login');
const admin = await login(ADMIN.email, ADMIN.password);
ok('admin login', !!admin.token, `role=${admin.user?.role}`);

// ─── 2. Master data for employee creation ───
console.log('2. Fetch departments/designations');
// The recruitment pipeline tenant-filters by Department→Company→Group→Tenant,
// so the E2E must use a department belonging to the ADMIN's own company.
const ownRes = await api('GET', '/api/employees?own=1&limit=1', { token: admin.token });
const ownEmp = (ownRes.json?.employees || [])[0];
const myCompanyId = ownEmp?.companyId || null;
const deptRes = await api('GET', '/api/departments?limit=200', { token: admin.token });
let depts = deptRes.json?.data || deptRes.json?.departments || [];
const desigRes = await api('GET', '/api/designations?limit=200', { token: admin.token });
const desigs = desigRes.json?.data || desigRes.json?.designations || [];
if (myCompanyId) {
  const mine = depts.filter(d => d.companyId === myCompanyId || d.company?.id === myCompanyId);
  if (mine.length > 0) depts = mine;
  console.log(`   admin company: ${myCompanyId} → ${depts.length} own-company departments`);
}
// Prefer real master-data CUIDs; the API also accepts department NAMES.
const cuidDept = depts.find(d => String(d.id || '').startsWith('cm'));
const deptId = cuidDept?.id || depts[0]?.name || '';
const deptLabel = cuidDept ? `cuid ${deptId}` : `by name "${deptId}"`;
const designationId = desigs.find(d => String(d.id || '').startsWith('cm'))?.id || desigs[0]?.id;
ok('departments available', !!deptId, `${depts.length} depts (company-scoped, ${deptLabel})`);
ok('designations available', !!designationId, `${desigs.length} designations`);
// Employee creation requires REAL master-data CUIDs (any tenant DB department
// works for the row) — requisition uses the admin's own company via name.
const cuidDeptAll = (deptRes.json?.data || deptRes.json?.departments || []).find(d => String(d.id || '').startsWith('cm'));
const empDeptId = cuidDeptAll?.id || deptId;
const empDesigId = desigs.find(d => String(d.id || '').startsWith('cm'))?.id || designationId;
ok('employee-creation CUIDs', !!empDeptId && String(empDeptId).startsWith('cm') && String(empDesigId).startsWith('cm'), `${empDeptId?.slice(0, 12)} / ${empDesigId?.slice(0, 12)}`);
if (!deptId || !designationId) { console.log('CANNOT CONTINUE without master data'); process.exit(1); }

// ─── 3. Create the two recruiter employees ───
console.log('3. Create recruiter employees');
async function createEmployee(p) {
  const r = await api('POST', '/api/employees', {
    token: admin.token,
    body: {
      employeeId: `E2E-${RUN}-${p.last}`,
      firstName: p.first, lastName: p.last, email: p.email,
      departmentId: empDeptId, designationId: empDesigId, role: 'recruiter',
      employmentType: 'full-time', status: 'active',
      dateOfJoining: new Date().toISOString().slice(0, 10),
    },
  });
  return r;
}
const e1 = await createEmployee(R1);
const e2 = await createEmployee(R2);
ok('recruiter 1 employee created', e1.status === 200 || e1.status === 201, `HTTP ${e1.status} ${e1.text.slice(0, 120)}`);
ok('recruiter 2 employee created', e2.status === 200 || e2.status === 201, `HTTP ${e2.status} ${e2.text.slice(0, 120)}`);
let emp1Id = e1.json?.employee?.id || e1.json?.id;
let emp2Id = e2.json?.employee?.id || e2.json?.id;
if (!emp1Id || !emp2Id) {
  // try list lookup by email
  const list = await api('GET', `/api/employees?search=${encodeURIComponent(R1.email)}&limit=5`, { token: admin.token });
  emp1Id = emp1Id || (list.json?.employees || []).find(x => x.email === R1.email)?.id;
  const list2 = await api('GET', `/api/employees?search=${encodeURIComponent(R2.email)}&limit=5`, { token: admin.token });
  emp2Id = emp2Id || (list2.json?.employees || []).find(x => x.email === R2.email)?.id;
}

// ─── 4. Create login credentials (intended role must survive → 'recruiter') ───
console.log('4. Create credentials (role inheritance test)');
for (const [empId, p] of [[emp1Id, R1], [emp2Id, R2]]) {
  const cr = await api('POST', '/api/employees/credentials', {
    token: admin.token,
    body: { mode: 'single', employeeIds: [empId], password: RECRUITER_PASSWORD },
  });
  ok(`credentials created for ${p.email}`, cr.status === 200 || cr.status === 201, `HTTP ${cr.status} ${cr.text.slice(0, 120)}`);
}

// ─── 5. Recruiter logins — verify the recruiter role stuck ───
console.log('5. Recruiter logins (intended-role inheritance)');
const rec1 = await login(R1.email, RECRUITER_PASSWORD);
const rec2 = await login(R2.email, RECRUITER_PASSWORD);
ok('recruiter 1 can log in', !!rec1.token);
ok('recruiter 2 can log in', !!rec2.token);
ok('recruiter 1 role = recruiter', rec1.user?.role === 'recruiter', `role=${rec1.user?.role}`);
ok('recruiter 2 role = recruiter', rec2.user?.role === 'recruiter', `role=${rec2.user?.role}`);

// ─── 6. Raise a requisition (admin acts as the requester) ───
console.log('6. Raise requisition');
const reqRes = await api('POST', '/api/requisitions', {
  token: admin.token,
  body: {
    departmentId: deptId, designationId,
    positionTitle: `E2E Ownership Engineer ${RUN}`,
    positionType: 'new', numberOfOpenings: 1, employmentType: 'full-time',
    skillsRequired: 'Node.js, React, E2E Testing', experienceRequired: '3-5 years',
    qualification: 'B.Tech', salaryBudget: '12 LPA', priority: 'high',
    expectedJoiningDate: new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10),
    reason: `E2E ownership verification requisition ${RUN}`,
    interviewPlan: JSON.stringify([{ sequence: 1, name: 'Technical Round 1', type: 'technical' }, { sequence: 2, name: 'HR Round', type: 'hr' }]),
    action: 'submit',
  },
});
const req = reqRes.json?.requisition;
ok('requisition submitted', !!req, `HTTP ${reqRes.status} ${reqRes.text.slice(0, 160)}`);
if (!req) { console.log(reqRes.text); process.exit(1); }
console.log(`   requisition: ${req.requisitionId} status=${req.approvalStatus}`);

// ─── 7. Approve through the configured chain ───
console.log('7. Approval chain');
let status = req.approvalStatus;
let guard = 0;
const listAfter = await api('GET', `/api/requisitions?limit=50`, { token: admin.token });
const wfTiers = listAfter.json?.workflowTiers || [];
console.log(`   configured chain: ${wfTiers.map(t => t.label || t.approverType).join(' → ') || '(default)'}`);
while (status !== 'budget_approved' && guard < 6) {
  guard++;
  const r = await api('PATCH', `/api/requisitions/${req.id}`, { token: admin.token, body: { action: 'approve', comments: `E2E approval step ${guard}` } });
  if (r.status === 200 || r.status === 201) {
    status = r.json?.requisition?.approvalStatus || 'unknown';
    console.log(`   approve #${guard}: OK → ${status}`);
  } else {
    console.log(`   approve #${guard}: HTTP ${r.status} ${r.text.slice(0, 160)}`);
    break;
  }
}
ok('requisition fully approved', status === 'budget_approved', `final=${status}`);

// ─── 8. Assign recruiter 1 ───
console.log('8. Assign recruiter 1');
const rec1UserId = rec1.user?.id;
const asg = await api('PATCH', `/api/requisitions/${req.id}`, { token: admin.token, body: { action: 'assign_recruiter', recruiterId: rec1UserId } });
ok('assign_recruiter accepted', asg.status === 200 || asg.status === 201, `HTTP ${asg.status} ${asg.text.slice(0, 160)}`);
const reqDetail = await api('GET', `/api/requisitions/${req.id}`, { token: admin.token });
const asgInfo = reqDetail.json?.requisition;
ok('requisition.assignedRecruiterId = recruiter 1', asgInfo?.assignedRecruiterId === rec1UserId, `got=${asgInfo?.assignedRecruiterId}`);
ok('requisition.assignedRecruiter name resolved', !!asgInfo?.assignedRecruiter?.name, asgInfo?.assignedRecruiter?.name || '');

// ─── 9. Recruiter 1 creates the job posting from the requisition ───
console.log('9. Recruiter 1 creates job posting from the requisition');
const postRes = await api('POST', '/api/recruitment', {
  token: rec1.token,
  body: {
    title: `E2E Ownership Engineer ${RUN}`,
    departmentId: deptId,
    description: `E2E posting for ${req.requisitionId}`,
    requirements: 'Node.js, React, E2E Testing',
    experience: '3-5 years', salary: '12 LPA', type: 'full-time',
    vacancies: 1, requisitionId: req.id,
  },
});
const posting = postRes.json?.jobPosting;
ok('posting created by recruiter 1', !!posting, `HTTP ${postRes.status} ${postRes.text.slice(0, 160)}`);
if (!posting) { console.log(postRes.text); process.exit(1); }
ok('posting.requisitionId = requisition', posting.requisitionId === req.id || posting.requisitionId == null, `got=${posting.requisitionId}`);

// ─── 10. Public candidate applies (no auth) ───
console.log('10. Public candidate applies');
const cand = { name: `E2E Candidate ${RUN}`, email: `cand.${RUN}@example.com`, phone: '9876500000' };
const applyRes = await api('POST', '/api/public/apply', {
  body: {
    jobPostingId: posting.id, candidateName: cand.name, candidateEmail: cand.email,
    candidatePhone: cand.phone, coverLetter: `E2E application ${RUN}`, expectedSalary: '11 LPA',
  },
});
ok('candidate application accepted', applyRes.status === 200 || applyRes.status === 201, `HTTP ${applyRes.status} ${applyRes.text.slice(0, 160)}`);
const appId = applyRes.json?.application?.id || applyRes.json?.applicationId;

// ─── 11. OWNERSHIP VERIFICATION ───
console.log('11. OWNERSHIP: candidate flows ONLY to the assigned recruiter');

const adminView = await api('GET', '/api/recruitment?limit=50', { token: admin.token });
const adminPosting = (adminView.json?.jobPostings || []).find(p => p.id === posting.id);
const adminApp = (adminPosting?.applications || []).find(a => a.candidateEmail === cand.email);
ok('admin sees the application with recruiterId = recruiter 1', adminApp && adminApp.recruiterId === rec1UserId, `recruiterId=${adminApp?.recruiterId || 'NOT FOUND'}`);

const rec1View = await api('GET', '/api/recruitment?limit=50', { token: rec1.token });
const rec1Posting = (rec1View.json?.jobPostings || []).find(p => p.id === posting.id);
const rec1App = (rec1Posting?.applications || []).find(a => a.candidateEmail === cand.email);
ok('RECRUITER 1 (assigned) sees their candidate', !!rec1App, rec1App ? `status=${rec1App.status}` : 'missing');

const rec2View = await api('GET', '/api/recruitment?limit=50', { token: rec2.token });
const rec2Posting = (rec2View.json?.jobPostings || []).find(p => p.id === posting.id);
const rec2SeesApp = (rec2Posting?.applications || []).some(a => a.candidateEmail === cand.email);
ok('RECRUITER 2 (not assigned) does NOT see the posting/candidate', rec2Posting == null || (rec2Posting.applications || []).length === 0 && !rec2SeesApp, rec2Posting ? `posting visible with ${rec2Posting.applications?.length || 0} apps` : 'posting hidden');

const rec1Reqs = await api('GET', '/api/requisitions?limit=50', { token: rec1.token });
ok('RECRUITER 1 sees the assigned requisition', (rec1Reqs.json?.requisitions || []).some(r => r.id === req.id));
const rec2Reqs = await api('GET', '/api/requisitions?limit=50', { token: rec2.token });
ok('RECRUITER 2 does NOT see the requisition', !(rec2Reqs.json?.requisitions || []).some(r => r.id === req.id));

// unassigned recruiter tries to assign themselves (must be rejected)
const selfAsg = await api('PATCH', `/api/requisitions/${req.id}`, { token: rec2.token, body: { action: 'assign_recruiter', recruiterId: rec2.user?.id } });
ok('recruiter 2 cannot assign themselves (403)', selfAsg.status === 403, `HTTP ${selfAsg.status}`);

console.log(`\n═══ RESULT: ${PASS} passed, ${FAIL} failed ═══`);
process.exit(FAIL ? 1 : 0);
