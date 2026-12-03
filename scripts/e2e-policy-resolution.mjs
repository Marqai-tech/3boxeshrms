/**
 * E2E — Attendance Policy Rules → Employee Policies screen → attendance behaviour.
 *
 * Flow verified (mirrors the user's screenshots):
 *  1. Tenant admin saves a wizard policy ("Policy Name", APR-001, effective
 *     2026-12-04, All-… scope) via POST /api/attendance-policy-versions.
 *  2. Employee opens My Profile → Policies: GET /api/employees/:id/policies
 *     must show the policy resolved (scheduled) in attendanceRules.
 *  3. Admin saves an effective policy (grace 7, allowance 2, half-day 21,
 *     weekly offs Friday+Saturday) → resolution switches to it.
 *  4. Employee check-in 10:10 (beyond 10:00+7 grace) → status 'late'.
 *  5. Check-in 10:35 (beyond shift start + 21 half-day threshold) → 'half_day'.
 *  6. my-summary uses the policy weekly offs (Fri+Sat) + employee screen shows
 *     the manual override after an admin PUT.
 */
const BASE = 'http://localhost:3100';

const j = (r) => r.json();
const post = (path, body, token) =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const get = (path, token) =>
  fetch(BASE + path, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
const put = (path, body, token) =>
  fetch(BASE + path, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

async function login(email, password) {
  const r = await post('/api/auth/login', { email, password });
  if (!r.ok) throw new Error(`login failed ${email}: ${r.status} ${JSON.stringify(await j(r))}`);
  const d = await j(r);
  return d.token || d.accessToken || d.data?.token;
}

const RESULTS = [];
const check = (name, cond, detail = '') => {
  RESULTS.push({ name, ok: !!cond, detail });
  console.log(`${cond ? '✔' : '✖'} ${name}${detail && !cond ? ' — ' + detail : ''}`);
};

(async () => {
  /* clean slate: remove this employee's attendance rows, any saved wizard
     policies and the manual override so the script is fully re-runnable */
  try {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:5433/hrms_main' });
    const empRows = await pool.query(`SELECT id FROM "Employee" WHERE email = 'employee@local.3boxeshrms.com'`);
    const cleanId = empRows.rows[0]?.id;
    if (cleanId) {
      await pool.query(`DELETE FROM "Attendance" WHERE "employeeId" = $1`, [cleanId]);
      await pool.query(`UPDATE "Employee" SET "attendancePolicyId" = NULL WHERE "id" = $1`, [cleanId]);
    }
    await pool.query(`DELETE FROM "AttendancePolicyVersion"`);
    await pool.end();
    console.log('✔ clean slate (attendance rows, policies, override cleared)');
  } catch (e) {
    console.warn('clean slate skipped:', e.message);
  }

  /* logins */
  const adminToken = await login('admin@local.3boxeshrms.com', 'Test@123');
  const empToken = await login('employee@local.3boxeshrms.com', 'Test@123');
  check('logins ok (admin + employee)', !!adminToken && !!empToken);

  const me = await j(await get('/api/auth/me', empToken));
  const empId = me?.employee?.id || me?.user?.employee?.id;
  check('employee id resolved from /api/auth/me', !!empId, JSON.stringify(me).slice(0, 200));

  /* 0. baseline: no attendance rules yet */
  const pol0 = await j(await get(`/api/employees/${empId}/policies`, empToken));
  check('baseline: attendanceRules present, nothing resolved', pol0?.data?.attendanceRules && pol0.data.attendanceRules.resolved === null,
    JSON.stringify(pol0?.data?.attendanceRules ?? null).slice(0, 200));

  /* 1. admin saves the user-mirroring policy (future effective 2026-12-04, All scope) */
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const scopeAll = {
    companyId: null, locationId: 'all', employmentType: 'All types', departmentId: 'all',
    gradeCategory: 'All grades', shiftId: 'all', employeeExceptionId: null,
    branchRequired: false, departmentRequired: false, gradeRequired: false,
  };
  const graceLate = {
    timeUnit: 'minutes', gracePeriodMinutes: 5, lateMarkWindowMinutes: 15, allowedLateCount: 4,
    deductionAction: 'Half day', halfDayIfLateBeyondMinutes: 21,
    specialApprovalOutcome: 'Cover all late marks as full day', notifyEmployee: 'Yes — in-app + email',
    convertAllOnBreach: true, exemptTourOd: true,
  };
  const early = {
    earlyLoginBufferMinutes: 30, earlyLoginAction: 'Ignore — count from shift start',
    earlyLogoutBufferMinutes: 30, earlyLogoutAction: 'Half day', ignoreEarlyPunchForOt: true,
  };
  const workingHours = {
    timeUnit: 'minutes', minFullDayMinutes: 480, halfDayMinutes: 240, policyBreakMinutes: 30,
    breakType: 'Excluded', lopWeightHalfDay: 0.5, singlePunchHandling: 'Absent',
    crossMidnightAttribution: 'Shift start (business date)', insertBreakWithoutPunch: true, bothPunchesRequired: true,
  };
  const overtime = {
    timeUnit: 'minutes', otBufferMinutes: 60, calculationMethod: 'Time beyond shift end (+ buffer)',
    appliesTo: 'Workers only (staff get comp-off)', dailyThresholdMinutes: 480, weeklyThresholdMinutes: 2880,
    multiplier: 2, preApprovalRequired: 'Yes — OT request before working', compOffExpiry: 'Same calendar year (no carry forward)',
    compOffConversion: 'Convert OT to comp-off (staff)', ignorePreShiftWork: true,
  };
  const weekend = {
    offDays: ['Saturday', 'Sunday'], weekStartsOn: 'Monday', worksOnWeekOffAction: 'Convert to comp-off',
    weekOffOtMultiplier: 2, minMinutesForWeekOffWork: 240, compOffCreditFullDay: 1,
    compOffValidity: 'Same calendar year (no carry forward)', weekOffWorkApproval: 'Manager approval before work',
    countTowardWeeklyOt: true, showExtraPresentInMuster: true, holidayOnWeekOffClaim: false,
  };
  const autoPresent = {
    minutesCreditedPerDay: 480, backfillWindowDays: 30, generationTime: '23:30',
    lateMarks: 'Exempt from late marks', overtime: 'No overtime',
    onLeaveTour: 'Leave entry wins over auto-present', regularisationWindowDays: '7',
    notify: 'Yes — monthly summary + exceptions', autoMarkAbsentOnJobFail: true, skipHolidaysWeekOffs: true,
  };

  const saveA = await post('/api/attendance-policy-versions', {
    policyCode: '', version: 'v1', name: 'Policy Name', policyStatus: 'Active',
    effectiveFrom: '2026-12-04', effectiveTo: null, description: 'user-mirroring policy',
    documentName: 'Mohith_Kumar_Reddy_Resume.pdf', documentSize: 204800,
    scope: scopeAll, graceLate, early, workingHours, overtime, weekend, autoPresent,
  }, adminToken);
  const savedA = await j(saveA);
  check('policy A saved (APR-001, effective 2026-12-04, All scope)', saveA.ok && savedA?.data?.policyCode === 'APR-001',
    JSON.stringify(savedA).slice(0, 300));

  /* 2. employee screen: resolved = A, scheduled */
  const pol1 = await j(await get(`/api/employees/${empId}/policies`, empToken));
  const att1 = pol1?.data?.attendanceRules;
  check('employee screen: policy A resolved with Scheduled phase',
    att1?.resolved?.id === savedA?.data?.id && att1?.resolved?.phase === 'scheduled',
    JSON.stringify(att1?.resolved ?? null));
  check('employee screen: source = scope (dynamic mapping)', att1?.source === 'scope', String(att1?.source));
  check('employee screen: option listed', (att1?.options ?? []).some(o => o.id === savedA?.data?.id && o.matched === true));

  /* 3. admin saves effective policy B with distinctive numbers */
  const saveB = await post('/api/attendance-policy-versions', {
    policyCode: '', version: 'v1', name: 'Night Crew Policy', policyStatus: 'Active',
    effectiveFrom: '2026-11-01', effectiveTo: null, description: 'effective policy for behaviour test',
    documentName: 'policy-b.pdf', documentSize: 1024,
    scope: scopeAll,
    /* grace 7 + window 15 = 22 → half-day threshold must be beyond 22 */
    graceLate: { ...graceLate, gracePeriodMinutes: 7, allowedLateCount: 2, halfDayIfLateBeyondMinutes: 25 },
    early, workingHours, overtime,
    weekend: { ...weekend, offDays: ['Friday', 'Saturday'] },
    autoPresent,
  }, adminToken);
  const savedB = await j(saveB);
  check('policy B saved (effective 2026-11-01, grace 7, allowance 2)', saveB.ok, JSON.stringify(savedB).slice(0, 300));

  const pol2 = await j(await get(`/api/employees/${empId}/policies`, empToken));
  const att2 = pol2?.data?.attendanceRules;
  check('resolution switches to effective policy B', att2?.resolved?.id === savedB?.data?.id && att2?.resolved?.phase === 'effective',
    JSON.stringify(att2?.resolved ?? null));
  check('both options offered in the dropdown', (att2?.options ?? []).length === 2);

  /* 4. behaviour: check-in 10:10 → late (beyond 10:00 + 7 grace) */
  // clean any attendance rows for this employee today before punching
  const cleanup = await post('/api/attendance/bulk-update', { ids: [], status: 'absent' }, adminToken).catch(() => null);

  const punchDay = today;
  const ci1 = await post('/api/attendance', { employeeId: empId, action: 'checkin', date: punchDay, localTime: '10:10' }, empToken);
  const ci1d = await j(ci1);
  check('check-in 10:10 → status late (policy grace 7)', ci1.ok && ci1d?.attendance?.status === 'late',
    JSON.stringify(ci1d).slice(0, 300));

  /* 5. behaviour: fresh day, check-in 10:35 → half_day (beyond start+21) */
  const nextDay = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(Math.min(28, d.getDate() + 2))}`;
  const ci2 = await post('/api/attendance', { employeeId: empId, action: 'checkin', date: nextDay, localTime: '10:35' }, empToken);
  const ci2d = await j(ci2);
  check('check-in 10:35 → half day (policy threshold 21)', ci2.ok && ci2d?.attendance?.status === 'half_day',
    JSON.stringify(ci2d).slice(0, 300));

  /* 5b. behaviour: check-in 10:05 → present (within grace) */
  const day3 = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(Math.min(28, d.getDate() + 4))}`;
  const ci3 = await post('/api/attendance', { employeeId: empId, action: 'checkin', date: day3, localTime: '10:05' }, empToken);
  const ci3d = await j(ci3);
  check('check-in 10:05 → present (within grace 7)', ci3.ok && ci3d?.attendance?.status === 'present',
    JSON.stringify(ci3d).slice(0, 300));

  /* 6. my-summary weekend: policy B weekly offs Friday+Saturday */
  const sum = await j(await get(`/api/attendance/my-summary?month=${today.slice(0, 7)}`, empToken));
  check('my-summary uses the policy weekly offs (Fri+Sat)', JSON.stringify((sum?.weekendDowUsed ?? sum?.data?.weekendDowUsed ?? []).sort()) === '[5,6]',
    JSON.stringify(sum).slice(0, 300));

  /* 7. admin manual override → source manual */
  const putRes = await put(`/api/employees/${empId}/policies`, { attendancePolicyId: savedA?.data?.id }, adminToken);
  check('admin PUT manual override accepted', putRes.ok);
  const pol3 = await j(await get(`/api/employees/${empId}/policies`, empToken));
  check('resolution now manual → policy A', pol3?.data?.attendanceRules?.source === 'manual' && pol3?.data?.attendanceRules?.resolved?.id === savedA?.data?.id,
    JSON.stringify(pol3?.data?.attendanceRules?.resolved ?? null));

  /* clear manual override so the scope mapping stays dynamic */
  await put(`/api/employees/${empId}/policies`, { attendancePolicyId: null }, adminToken);

  const failed = RESULTS.filter(r => !r.ok);
  console.log(`\n=== E2E: ${RESULTS.length - failed.length}/${RESULTS.length} passed ===`);
  if (failed.length) {
    console.log('FAILED:', failed.map(f => f.name).join(' | '));
    process.exit(1);
  }
})().catch((e) => { console.error('E2E crashed:', e); process.exit(1); });
