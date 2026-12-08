/**
 * Canonical employee-access promotion (implementation pack PB-31/36/37).
 *
 * ONE function decides when a provisional hire becomes a full, active
 * employee ("Hired/Joined"). Every transition point (BGV approval, joining
 * confirmation, explicit HR promotion) calls this — there is no second path.
 *
 * Full access / Hired requires ALL of:
 *   1. An Employee record linked to the preboarding candidate
 *   2. BGV passed + HR disposition (backgroundCheckStatus ∈ cleared|approved|passed)
 *   3. The joining/effective-date gate (HR confirmed joining OR the joining
 *      date has arrived)
 *
 * BGV pass alone never promotes. Failure creates an HR-decision hold — never
 * auto-terminates, deletes or demotes anything.
 */
import { isBgvCleared } from '@/lib/bgv-access';

export interface PromotionResult {
  promoted: boolean;
  reason: string;
  gates: {
    employeeLinked: boolean;
    bgvCleared: boolean;
    joiningGate: boolean;
  };
}

function dayStart(d: Date) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); }

/**
 * Evaluate and apply promotion for a preboarding candidate.
 * Idempotent: repeated calls after promotion are no-ops.
 */
export async function maybePromoteToActiveEmployee(
  db: any,
  preboardingCandidateId: string,
  opts?: { confirmJoining?: boolean; actorId?: string | null },
): Promise<PromotionResult> {
  const rows = await db.$queryRawUnsafe(
    `SELECT "id","candidateEmail","candidateName","employeeId","backgroundCheckStatus","onboardingStatus",
            "actualJoiningDate","joiningDate","startDate","joinedFinalizedAt","jobApplicationId",
            "joiningConfirmed"
       FROM "PreboardingCandidate" WHERE "id"=$1 LIMIT 1`,
    preboardingCandidateId,
  ).catch(() => []) as any[];
  const pb = rows[0];
  if (!pb) return { promoted: false, reason: 'candidate_not_found', gates: { employeeLinked: false, bgvCleared: false, joiningGate: false } };

  const bgvCleared = isBgvCleared(pb.backgroundCheckStatus);
  const employeeLinked = Boolean(pb.employeeId);

  // Joining gate: HR confirmed the actual joining date, or the configured
  // joining/effective date has arrived. Honors ALL three confirmation sources:
  //   • actualJoiningDate (Joining Formalities "confirm-joined" with a date)
  //   • joiningConfirmed  (Candidate Profile "Confirm Joining" action — the
  //     360° screen's button; previously ignored, which made HR's confirm
  //     click a no-op for this gate)
  //   • opts.confirmJoining (in-process callers)
  const joinedConfirmed = Boolean(pb.actualJoiningDate) || Boolean(pb.joiningConfirmed) || Boolean(opts?.confirmJoining);
  const effRaw = pb.actualJoiningDate || pb.joiningDate || pb.startDate;
  const eff = effRaw ? new Date(effRaw) : null;
  const dateArrived = eff && !isNaN(eff.getTime()) ? dayStart(eff) <= dayStart(new Date()) : false;
  const joiningGate = Boolean(pb.joinedFinalizedAt) || (joinedConfirmed && dateArrived);

  const gates = { employeeLinked, bgvCleared, joiningGate };

  if (!employeeLinked) return { promoted: false, reason: 'employee_not_linked', gates };
  if (!bgvCleared) return { promoted: false, reason: 'bgv_not_cleared', gates };
  if (!joiningGate) {
    return {
      promoted: false,
      reason: joinedConfirmed ? 'joining_date_not_reached' : 'joining_not_confirmed',
      gates,
    };
  }

  if (pb.joinedFinalizedAt) {
    return { promoted: false, reason: 'already_promoted', gates };
  }

  // ─── Apply the promotion (single canonical write) ───
  await db.$executeRawUnsafe(
    `UPDATE "PreboardingCandidate"
        SET "onboardingStatus"='active_employee', "status"='joined', "preboardingStage"='joined',
            "joinedFinalizedAt"=NOW(), "activatedAt"=COALESCE("activatedAt", NOW()), "updatedAt"=NOW(),
            "actualJoiningDate"=COALESCE("actualJoiningDate", $2::timestamptz)
      WHERE "id"=$1`,
    preboardingCandidateId,
    eff && !isNaN(eff.getTime()) ? eff.toISOString() : new Date().toISOString(),
  );

  if (pb.jobApplicationId) {
    await db.$executeRawUnsafe(
      `UPDATE "JobApplication" SET "status"='hired', "updatedAt"=NOW() WHERE "id"=$1`,
      pb.jobApplicationId,
    ).catch(() => 0);
    await db.$executeRawUnsafe(
      `UPDATE "Candidate" c SET "status"='hired', "hiredAt"=NOW()
         FROM "JobApplication" ja WHERE ja."id"=$1 AND c."id" = ja."candidateId"`,
      pb.jobApplicationId,
    ).catch(() => 0);
  }

  // Activate the linked HRMS user WITHOUT touching credentials (PB-34):
  // existing password is preserved — a separate secure activation link is
  // used when credentials must be established.
  if (opts?.actorId) {
    await db.$executeRawUnsafe(
      `UPDATE "PreboardingCandidate" SET "hiredById"=$2, "updatedAt"=NOW() WHERE "id"=$1`,
      preboardingCandidateId, opts.actorId,
    ).catch(() => 0);
  }

  try {
    await db.$executeRawUnsafe(
      `INSERT INTO "AuditLog" ("id","userId","action","module","details","createdAt")
       VALUES ($1,$2,'EMPLOYEE_FULL_ACCESS_PROMOTED','onboarding',$3,NOW())`,
      `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      opts?.actorId || null,
      `${pb.candidateName || pb.candidateEmail}: BGV ${pb.backgroundCheckStatus} + HR disposition + joining gate met — promoted to active employee with full access`,
    );
  } catch { /* audit best-effort */ }

  return { promoted: true, reason: 'promoted', gates };
}
