/**
 * Onboarding module schema guard (BRD §7–§10 — 2025-12 onboarding rework).
 *
 * The onboarding module added three new tables and four AssetAssignment
 * columns. Tenant databases are provisioned ahead of deploys, so a freshly
 * deployed tenant DB can lag behind the code. Every new onboarding API route
 * calls `ensureOnboardingSchema(db)` ONCE (in-process cached) to apply
 * idempotent DDL against whichever database the tenant routes to.
 *
 * All statements are IF NOT EXISTS / IF NOT NULL-safe — re-runs are no-ops.
 */
import type PrismaClient from '@/generated/prisma/client';

const DDL: string[] = [
  // ─── ItProvisioning (BRD §8.6B — structured IT account provisioning) ───
  `CREATE TABLE IF NOT EXISTS "ItProvisioning" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "employeeId" TEXT NOT NULL,
    "emailId" TEXT,
    "loginUsername" TEXT,
    "applicationAccess" TEXT,
    "roleProfile" TEXT,
    "vpnAccess" TEXT,
    "softwareAccess" TEXT,
    "accessStartDate" TIMESTAMP(3),
    "provisionedByName" TEXT,
    "provisionedById" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ItProvisioning_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ItProvisioning_employeeId_key" ON "ItProvisioning"("employeeId")`,
  `CREATE INDEX IF NOT EXISTS "ItProvisioning_employeeId_idx" ON "ItProvisioning"("employeeId")`,

  // ─── OnboardingTemplatePackage (BRD §10.3 — named multi-task checklist) ───
  `CREATE TABLE IF NOT EXISTS "OnboardingTemplatePackage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "department" TEXT,
    "designation" TEXT,
    "employmentType" TEXT,
    "workMode" TEXT,
    "targetDays" INTEGER NOT NULL DEFAULT 14,
    "requiredPolicies" JSONB,
    "requiredTrainings" JSONB,
    "followUpSchedule" JSONB,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OnboardingTemplatePackage_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "OnboardingTemplatePackage_tenantId_idx" ON "OnboardingTemplatePackage"("tenantId")`,

  // ─── OnboardingTemplatePackageTask (task rows inside a package) ───
  `CREATE TABLE IF NOT EXISTS "OnboardingTemplatePackageTask" (
    "id" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "task" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'general',
    "ownerRole" TEXT,
    "dueOffsetDays" INTEGER NOT NULL DEFAULT 0,
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "kra" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OnboardingTemplatePackageTask_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "OnboardingTemplatePackageTask_packageId_idx" ON "OnboardingTemplatePackageTask"("packageId")`,

  // ─── AssetAssignment: BRD §8.6A allocation form columns ───
  `ALTER TABLE "AssetAssignment" ADD COLUMN IF NOT EXISTS "accessories" TEXT`,
  `ALTER TABLE "AssetAssignment" ADD COLUMN IF NOT EXISTS "issuedByName" TEXT`,
  `ALTER TABLE "AssetAssignment" ADD COLUMN IF NOT EXISTS "acknowledgedAt" TIMESTAMP(3)`,
  `ALTER TABLE "AssetAssignment" ADD COLUMN IF NOT EXISTS "acknowledgedByName" TEXT`,

  // ─── OnboardingClosure: three-step review flow (open | review_requested | closed) ───
  `ALTER TABLE "OnboardingClosure" ADD COLUMN IF NOT EXISTS "tenantId" TEXT`,

  // ─── PreboardingCandidate: onboarding status mirror (workforce list SQL) ───
  `ALTER TABLE "PreboardingCandidate" ADD COLUMN IF NOT EXISTS "onboardingStatus" TEXT`,

  // ─── FKs (best-effort) ───
  `DO $$ BEGIN
     ALTER TABLE "ItProvisioning" ADD CONSTRAINT "ItProvisioning_employeeId_fkey"
       FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_table THEN NULL; END $$`,
  `DO $$ BEGIN
     ALTER TABLE "OnboardingTemplatePackageTask" ADD CONSTRAINT "OnboardingTemplatePackageTask_packageId_fkey"
       FOREIGN KEY ("packageId") REFERENCES "OnboardingTemplatePackage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_table THEN NULL; END $$`,
];

const g = globalThis as unknown as { __onboardingSchemaGuard?: Promise<void> };

/**
 * Applies the onboarding DDL once per process. Failures are logged but never
 * fatal — the route still tries to serve (Prisma errors will surface the real
 * problem if the table genuinely cannot be created).
 */
export async function ensureOnboardingSchema(db: PrismaClient | Record<string, any>): Promise<void> {
  if (g.__onboardingSchemaGuard) return g.__onboardingSchemaGuard;
  g.__onboardingSchemaGuard = (async () => {
    for (const stmt of DDL) {
      try {
        await (db as any).$executeRawUnsafe(stmt);
      } catch (e: any) {
        const msg = String(e?.message || e);
        if (!/already exists|duplicate/i.test(msg)) {
          console.warn('[onboarding-schema-guard] statement failed (non-fatal):', msg.substring(0, 160));
        }
      }
    }
  })();
  return g.__onboardingSchemaGuard;
}
