/**
 * Seed the LOCAL embedded Postgres (127.0.0.1:5433/postgres) with the
 * test tenant (test-marqaitech), the tenant-admin user (madhuri@marqaitech.com
 * / MarqAI@2026), a company + departments, and two AttendancePolicyVersion
 * rows so the Shift Creation wizard's policy dropdowns have REAL data on the
 * localhost preview. Localhost only — never touches any remote DB.
 *
 * Usage: node scripts/seed-local-dev.mjs
 */
import pg from 'pg'
import crypto from 'crypto'

const CONN = 'postgresql://postgres:postgres@127.0.0.1:5433/postgres'

const now = Date.now()
let counter = 0
const cuid = () => `cm${now.toString(36)}${(++counter).toString(36)}${crypto.randomBytes(6).toString('hex')}`

// bcrypt hash of "MarqAI@2026" (cost 10)
const bcrypt = (await import('bcryptjs')).default
const PASSWORD_HASH = bcrypt.hashSync('MarqAI@2026', 10)

const c = new pg.Client({ connectionString: CONN })
await c.connect()

const q = async (sql, params = []) => {
  try {
    return (await c.query(sql, params)).rows
  } catch (e) {
    console.log('[seed:skip]', sql.slice(0, 60).replace(/\s+/g, ' '), '→', e.message.split('\n')[0])
    return []
  }
}

/* ── 1. tenant (test-marqaitech) ── */
const tenantId = 'clt' + crypto.randomBytes(6).toString('hex')
await q(
  `INSERT INTO "Tenant" (id, name, slug, status, plan, "subscriptionSeats", "createdAt", "updatedAt")
   VALUES ($1, 'Test MarqAI Tech', 'test-marqaitech', 'active', 'pro', 50, now(), now())
   ON CONFLICT (slug) DO NOTHING`,
  [tenantId],
)
const tenant = (await q(`SELECT id FROM "Tenant" WHERE slug='test-marqaitech'`))[0]
const TID = tenant?.id || tenantId
console.log('[seed] tenant id:', TID)

/* ── 2. company + company group ── */
const groupId = cuid()
await q(
  `INSERT INTO "CompanyGroup" (id, name, "tenantId", "createdAt", "updatedAt")
   VALUES ($1, 'TechCorp Group', $2, now(), now()) ON CONFLICT DO NOTHING`,
  [groupId, TID],
)
const companyId = cuid()
await q(
  `INSERT INTO "Company" (id, name, code, status, "isActive", "tenantId", "companyGroupId", "createdAt", "updatedAt")
   VALUES ($1, 'TechCorp Global', 'TCG', 'active', true, $2, $3, now(), now()) ON CONFLICT DO NOTHING`,
  [companyId, TID, groupId],
)
const company = (await q(`SELECT id FROM "Company" WHERE code='TCG' AND "tenantId"=$1`, [TID]))[0]
const CID = company?.id || companyId
console.log('[seed] company id:', CID)

/* ── 3. departments ── */
for (const name of ['Engineering', 'Human Resources', 'Operations']) {
  await q(
    `INSERT INTO "Department" (id, name, "companyId", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, now(), now()) ON CONFLICT DO NOTHING`,
    [cuid(), name, CID],
  )
}

/* ── 4. tenant-admin user ── */
const email = 'madhuri@marqaitech.com'
await q(`DELETE FROM "User" WHERE email=$1`, [email])
await q(
  `INSERT INTO "User" (id, email, password, name, role, status, "isActive", "tenantId", "companyId", "createdAt", "updatedAt")
   VALUES ($1, $2, $3, 'Madhuri Tenant Admin', 'tenant_admin', 'active', true, $4, $5, now(), now())`,
  [cuid(), email, PASSWORD_HASH, TID, CID],
)
const user = (await q(`SELECT id, role FROM "User" WHERE email=$1`, [email]))[0]
console.log('[seed] user:', user?.id, user?.role)

/* ── 5. two AttendancePolicyVersion rows (real policy-rules data for the
        wizard's "Select a Policy from Policy Rules" dropdowns) ── */
const policyA = {
  policyCode: 'APR-001',
  version: 'v1',
  name: 'Plant floor rules',
  policyStatus: 'Active',
  effectiveFrom: new Date(now - 30 * 864e5),
  effectiveTo: null,
  description: 'Day-shift plant floor discipline rules',
  scopeJson: { branchRequired: true },
  graceLateJson: {
    timeUnit: 'minutes',
    gracePeriodMinutes: 7,
    lateMarkWindowMinutes: 20,
    allowedLateCount: 5,
    deductionAction: 'Half day',
    halfDayIfLateBeyondMinutes: 25,
    specialApprovalOutcome: 'Cover all late marks as full day',
    notifyEmployee: 'Yes — in-app + email',
    convertAllOnBreach: true,
    exemptTourOd: true,
    early: {
      earlyLoginBufferMinutes: 25,
      earlyLoginAction: 'Ignore — count from shift start',
      earlyLogoutBufferMinutes: 35,
      earlyLogoutAction: 'LOP fraction',
      ignoreEarlyPunchForOt: true,
    },
  },
  workingHoursJson: {
    timeUnit: 'minutes',
    minFullDayMinutes: 540,
    halfDayMinutes: 240,
    policyBreakMinutes: 45,
    breakType: 'Excluded',
    lopWeightHalfDay: 0.5,
    singlePunchHandling: 'Absent',
    crossMidnightAttribution: 'Shift start (business date)',
    insertBreakWithoutPunch: true,
    bothPunchesRequired: true,
  },
  overtimeJson: {
    timeUnit: 'minutes',
    otBufferMinutes: 30,
    calculationMethod: 'Time beyond shift end (+ buffer)',
    appliesTo: 'Workers only (staff get comp-off)',
    dailyThresholdMinutes: 420,
    weeklyThresholdMinutes: 2400,
    multiplier: 2,
    preApprovalRequired: 'Yes — OT request before working',
    compOffExpiry: 'Same calendar year (no carry forward)',
    compOffConversion: 'Convert OT to comp-off (staff)',
    ignorePreShiftWork: true,
  },
  weekendJson: { offDays: ['Sunday'], weekStartsOn: 'Monday' },
  autoPresentJson: { minutesCreditedPerDay: 0 },
  priority: 10,
  status: 'active',
  createdBy: user?.id,
}
const policyB = JSON.parse(JSON.stringify(policyA))
policyB.policyCode = 'APR-002'
policyB.version = 'v1'
policyB.name = 'Office staff rules'
policyB.description = 'Office timings, relaxed grace'
policyB.graceLateJson.gracePeriodMinutes = 10
policyB.graceLateJson.lateMarkWindowMinutes = 15
policyB.graceLateJson.allowedLateCount = 4
policyB.workingHoursJson.minFullDayMinutes = 480
policyB.workingHoursJson.policyBreakMinutes = 60
policyB.overtimeJson.otBufferMinutes = 60
policyB.overtimeJson.dailyThresholdMinutes = 480
policyB.overtimeJson.weeklyThresholdMinutes = 2880
policyB.priority = 5

for (const p of [policyA, policyB]) {
  await q(
    `INSERT INTO "AttendancePolicyVersion"
      (id, "companyId", "policyCode", version, name, "policyStatus", "effectiveFrom", "effectiveTo",
       description, "scopeJson", "graceLateJson", "workingHoursJson", "overtimeJson", "weekendJson",
       "autoPresentJson", priority, status, "createdBy", "createdAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, now())`,
    [
      cuid(), CID, p.policyCode, p.version, p.name, p.policyStatus,
      p.effectiveFrom, p.effectiveTo, p.description,
      JSON.stringify(p.scopeJson), JSON.stringify(p.graceLateJson),
      JSON.stringify(p.workingHoursJson), JSON.stringify(p.overtimeJson),
      JSON.stringify(p.weekendJson), JSON.stringify(p.autoPresentJson),
      p.priority, p.status, p.createdBy,
    ],
  )
}
console.log('[seed] attendance policy versions: 2 (APR-001, APR-002)')

/* ── 6. one existing shift so the listing screen is not empty ── */
await q(
  `INSERT INTO "Shift"
    (id, name, code, type, "startTime", "endTime", "crossMidnight", "breakDuration", "graceTime",
     "earlyInGrace", "lateInGrace", "earlyOutGrace", "otEnabled", "otThresholdMinutes",
     "otBufferAfterShiftEnd", "nightAllowanceApplicable", timezone, status, "companyId",
     "minimumDailyHours", "lateMarkWindow", "allowedLateCount", "deductionAction",
     "halfDayIfLateBeyond", "earlyLoginAction", "earlyLogoutAction", "otPolicy",
     "overtimeCalculationMethod", "weeklyOtThreshold", "createdAt", "updatedAt")
   VALUES ($1,'MID DAY','MD','fixed','09:30','18:30',false,60,15,15,15,15,false,480,
     0,false,'Asia/Kolkata','active',$2,'08:00',15,3,'Half-day',30,
     'None — count from the start','Half-day',NULL,'Standard',40,now(),now())`,
  [cuid(), CID],
)
console.log('[seed] starter shift: MID DAY')

await c.end()
console.log('[seed] DONE — login with madhuri@marqaitech.com / MarqAI@2026 on localhost')
