/**
 * Shift table schema drift healing (module-extracted from the shifts API).
 *
 * Older tenant databases were created with the original Shift columns only.
 * Prisma still SELECTs/INSERTs every field the schema declares (client-side
 * defaults are written into the INSERT), so any missing column makes the
 * whole shifts API fail with P2022 "column does not exist" — a 500 on every
 * create/update and even on the listing SELECT.
 *
 * ensureShiftColumns() compares the live table against the full column map
 * below and ALTERs in whatever is missing (idempotent — safe on every call,
 * cached per process after the first run).
 *
 * ─── Drift guard ───
 * prisma/schema.prisma is the source of truth. The test next to this file
 * (ensure-columns.test.ts) parses the Shift model and FAILS when the schema
 * gains a scalar column that is missing here — so a future schema change can
 * never re-introduce the 500. When the test fails, add the column to
 * SHIFT_COLUMN_SQL below with a type + default matching the schema.
 */

/* Column name → ALTER TABLE fragment for the "Shift" table. Types must match
 * prisma/schema.prisma (Postgres): String?→TEXT, Int→INTEGER, Float→DOUBLE
 * PRECISION, Boolean→BOOLEAN, Json?→JSONB. @default values become SQL
 * DEFAULTs so existing rows backfill instead of violating NOT NULL. */
export const SHIFT_COLUMN_SQL: Record<string, string> = {
  // core original columns (present since the first migration — included so
  // brand-new tenant DBs and partially-migrated ones both heal)
  name: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "name" TEXT NOT NULL DEFAULT ''`,
  startTime: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "startTime" TEXT NOT NULL DEFAULT '09:00'`,
  endTime: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "endTime" TEXT NOT NULL DEFAULT '18:00'`,
  status: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active'`,
  companyId: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "companyId" TEXT NOT NULL DEFAULT ''`,
  // Task 57 + shift master wizard columns (additive)
  code: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "code" TEXT`,
  type: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "type" TEXT NOT NULL DEFAULT 'fixed'`,
  crossMidnight: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "crossMidnight" BOOLEAN NOT NULL DEFAULT false`,
  breakDuration: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "breakDuration" INTEGER NOT NULL DEFAULT 60`,
  breakIntervals: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "breakIntervals" JSONB`,
  graceTime: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "graceTime" INTEGER NOT NULL DEFAULT 15`,
  earlyInGrace: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyInGrace" INTEGER NOT NULL DEFAULT 15`,
  lateInGrace: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "lateInGrace" INTEGER NOT NULL DEFAULT 15`,
  earlyOutGrace: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyOutGrace" INTEGER NOT NULL DEFAULT 15`,
  lateOutGrace: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "lateOutGrace" INTEGER NOT NULL DEFAULT 15`,
  earliestCheckIn: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earliestCheckIn" TEXT`,
  latestCheckOut: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "latestCheckOut" TEXT`,
  otEnabled: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otEnabled" BOOLEAN NOT NULL DEFAULT false`,
  otThresholdMinutes: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otThresholdMinutes" INTEGER NOT NULL DEFAULT 480`,
  otMultiplier: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.5`,
  otApprovalRequired: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otApprovalRequired" BOOLEAN NOT NULL DEFAULT true`,
  otBufferAfterShiftEnd: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otBufferAfterShiftEnd" DOUBLE PRECISION NOT NULL DEFAULT 0`,
  nightAllowanceApplicable: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "nightAllowanceApplicable" BOOLEAN NOT NULL DEFAULT false`,
  // Shift Creation wizard full-payload persistence (additive)
  minimumDailyHours: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "minimumDailyHours" TEXT DEFAULT '08:00'`,
  lateMarkWindow: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "lateMarkWindow" INTEGER NOT NULL DEFAULT 15`,
  allowedLateCount: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "allowedLateCount" INTEGER NOT NULL DEFAULT 3`,
  deductionAction: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "deductionAction" TEXT DEFAULT 'Half-day'`,
  halfDayIfLateBeyond: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "halfDayIfLateBeyond" INTEGER NOT NULL DEFAULT 30`,
  earlyLoginAction: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyLoginAction" TEXT DEFAULT 'None — count from the start'`,
  earlyLogoutAction: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "earlyLogoutAction" TEXT DEFAULT 'Half-day'`,
  otPolicy: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "otPolicy" TEXT`,
  overtimeCalculationMethod: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "overtimeCalculationMethod" TEXT DEFAULT 'Standard'`,
  weeklyOtThreshold: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "weeklyOtThreshold" DOUBLE PRECISION NOT NULL DEFAULT 40`,
  // scoping (empty/undefined = all departments) — THE column that was missing
  // when the wizard's department scoping started being persisted (commit
  // 28646907): it exists in the schema but was never ALTERed into existing
  // tenant DBs, so every Shift write referencing it 500'd.
  departments: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "departments" JSONB`,
  // punch compliance links
  geofenceId: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "geofenceId" TEXT`,
  allowedIpAddresses: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "allowedIpAddresses" TEXT`,
  timezone: `ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "timezone" TEXT DEFAULT 'Asia/Kolkata'`,
}

/** Columns managed by Prisma itself — never ALTERed, but listed for the guard. */
const PRISMA_MANAGED = new Set(['id', 'createdAt', 'updatedAt'])

let shiftColumnsReady = false

/**
 * Bring the live "Shift" table up to the schema's column set.
 * Safe to call on every shifts-API request: the first call ALTERs what is
 * missing (ADD COLUMN IF NOT EXISTS), later calls return immediately.
 */
export async function ensureShiftColumns(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }): Promise<void> {
  if (shiftColumnsReady) return
  for (const sql of Object.values(SHIFT_COLUMN_SQL)) {
    try {
      await db.$executeRawUnsafe(sql)
    } catch {
      // Column already exists with a different form, or the table is briefly
      // locked — the original code swallowed these and the API kept working;
      // keep that behaviour so healing can never *cause* a 500.
    }
  }
  shiftColumnsReady = true
}

/** Test hook: reset the per-process cache between test runs. */
export function resetShiftColumnsCacheForTests(): void {
  shiftColumnsReady = false
}
