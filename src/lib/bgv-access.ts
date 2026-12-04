/**
 * BGV-based employee access restriction.
 *
 * A new hire whose Background Verification is still IN PROCESS (not yet
 * approved/passed) gets RESTRICTED access in the HRMS portal:
 *   - ONLY the Leave and Attendance modules are visible
 *   - both are strictly VIEW-ONLY (no applying, cancelling, punching or
 *     regularizing — enforced server-side in the write APIs too)
 * Once BGV is approved and passed (backgroundCheckStatus = cleared), the
 * employee automatically receives full employee access.
 *
 * The link is Employee.preboardingCandidateId (schema-sync runtime column)
 * → PreboardingCandidate.backgroundCheckStatus.
 */

export interface BgvAccessInfo {
  /** true → view-only Leave & Attendance only */
  restricted: boolean;
  /** pending | in_progress | cleared | failed | null (no preboarding link) */
  bgvStatus: string | null;
  preboardingCandidateId: string | null;
}

/** BGV statuses that count as approved & passed. */
export function isBgvCleared(status: string | null | undefined): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'cleared' || s === 'approved' || s === 'passed';
}

/**
 * Resolve the BGV access state for a logged-in User (by userId).
 *
 * Employees with no preboarding link (regular hires) are never restricted.
 * The lookup is defensive: any DB/column error resolves to full access so a
 * schema drift can never lock an unrelated employee out of the portal.
 */
export async function getBgvAccessForUser(db: any, userId: string): Promise<BgvAccessInfo> {
  const full: BgvAccessInfo = { restricted: false, bgvStatus: null, preboardingCandidateId: null };
  if (!db || !userId) return full;
  try {
    const empRows = await db.$queryRawUnsafe(
      `SELECT "preboardingCandidateId" FROM "Employee" WHERE "userId" = $1 LIMIT 1`,
      userId,
    ) as any[];
    const pbId = empRows?.[0]?.preboardingCandidateId;
    if (!pbId) return full;
    const pbRows = await db.$queryRawUnsafe(
      `SELECT "backgroundCheckStatus" FROM "PreboardingCandidate" WHERE "id" = $1 LIMIT 1`,
      pbId,
    ).catch(() => []) as any[];
    const bgvStatus = pbRows?.[0]?.backgroundCheckStatus ? String(pbRows[0].backgroundCheckStatus) : null;

    // Configurable rule (Preboarding Settings → "Full access requires BGV
    // passed"). Default ON — hires without cleared BGV get restricted access.
    // When OFF every hired employee has full access immediately.
    let fullAccessRequiresBgv = true;
    try {
      const cfgRows = await db.$queryRawUnsafe(
        `SELECT "value" FROM "Setting" WHERE "category"='preboarding' AND "key"='fullAccessRequiresBgv' AND "companyId" IS NULL LIMIT 1`,
      ).catch(() => []) as any[];
      if (cfgRows?.length && cfgRows[0].value === 'false') fullAccessRequiresBgv = false;
    } catch { /* keep default */ }
    if (!fullAccessRequiresBgv) {
      return { restricted: false, bgvStatus, preboardingCandidateId: String(pbId) };
    }

    return {
      restricted: bgvStatus !== null && !isBgvCleared(bgvStatus),
      bgvStatus,
      preboardingCandidateId: String(pbId),
    };
  } catch (e: any) {
    console.warn('[bgv-access] lookup failed (resolving to full access):', e?.message || e);
    return full;
  }
}

/**
 * Convenience guard for write APIs: throws a plain object the callers convert
 * into a 403 response when the requesting user is a BGV-pending employee.
 */
export async function assertBgvWriteAllowed(db: any, userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  const info = await getBgvAccessForUser(db, userId);
  if (info.restricted) {
    const err: any = new Error(
      'Your background verification (BGV) is still in process — you currently have view-only access to Leave and Attendance. Editing is enabled once BGV is approved.',
    );
    err.status = 403;
    err.code = 'BGV_RESTRICTED';
    throw err;
  }
}
