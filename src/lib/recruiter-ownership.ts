// ============================================================================
// Recruiter ownership (2026-12 requisition → recruiter flow)
// ============================================================================
//
// Once a requisition is fully approved, HR assigns a recruiter to it. That
// recruiter owns EVERYTHING downstream: the job posting created from the
// requisition, every candidate who applies to that posting, their interviews,
// their offer — until hired.
//
// Ownership is stamped at APPLY TIME on JobApplication.recruiterId, resolved
// through JobPosting.requisitionId → Requisition.assignedRecruiterId. The
// raw-SQL guards below keep tenant DBs working before the build-time schema
// sync adds the new additive columns (same pattern as positionTitle).

/** Resolve the requisition's assigned recruiter user id for a job posting. */
export async function resolveAssignedRecruiterId(
  db: Record<string, any>,
  jobPostingId: string,
): Promise<string | null> {
  if (!jobPostingId) return null;
  try {
    await db.$executeRawUnsafe(`ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "recruiterId" TEXT`);
    await db.$executeRawUnsafe(`ALTER TABLE "JobPosting" ADD COLUMN IF NOT EXISTS "requisitionId" TEXT`);
    await db.$executeRawUnsafe(`ALTER TABLE "Requisition" ADD COLUMN IF NOT EXISTS "assignedRecruiterId" TEXT`);
    const postingRows = await db.$queryRawUnsafe(
      `SELECT "requisitionId" FROM "JobPosting" WHERE "id" = $1 LIMIT 1`,
      jobPostingId,
    ) as any[];
    const requisitionId = postingRows[0]?.requisitionId || null;
    if (!requisitionId) return null;
    const reqRows = await db.$queryRawUnsafe(
      `SELECT "assignedRecruiterId" FROM "Requisition" WHERE "id" = $1 LIMIT 1`,
      requisitionId,
    ) as any[];
    return reqRows[0]?.assignedRecruiterId || null;
  } catch {
    return null;
  }
}
