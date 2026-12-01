import { NextResponse } from 'next/server';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { ensureSchemaSynced, withSchemaSync, REFERRAL_HEAL_STATEMENTS } from '@/lib/schema-sync';

// Heals a drifted/missing Referral table on whichever DB this route uses
// (platform or dedicated tenant DB) before retrying the failed query.
const referralSyncOpts = (client: unknown) => ({ db: client as { $executeRawUnsafe: (q: string) => Promise<unknown> }, healStatements: REFERRAL_HEAL_STATEMENTS });

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

/**
 * GET /api/referrals
 *
 * Lists referrals created by the currently authenticated employee.
 *
 * The decoded JWT contains `userId` (User.id). We resolve the matching
 * Employee record (Employee.userId is unique) and return only that
 * employee's referrals — so employees only see their own referrals,
 * regardless of what referrerEmployeeId they might pass.
 *
 * Query params:
 *   - status: filter by status (pending | applied | interviewed | offered | hired | rejected | bonus_paid)
 *   - jobId: filter by jobPostingId
 */
export async function GET(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) {
      return NextResponse.json(
        { error: 'No token provided' },
        { status: 401, headers: corsHeaders() }
      );
    }
    const decoded = await verifyToken(token);
    if (!decoded) {
      return NextResponse.json(
        { error: 'Invalid or expired token' },
        { status: 401, headers: corsHeaders() }
      );
    }

    await ensureSchemaSynced();

    const { searchParams } = new URL(request.url);

    // ─── Cockpit scope (?scope=all): HR/Admin tenant-wide referral view ───
    // Returns every referral in the tenant plus the aggregated KPI stats,
    // referrer leaderboard, bonus payout queue and the referral bonus policy
    // (from Offer Rules → Workflow Configuration). Employee callers fall
    // through to their own scoped list below.
    const scope = searchParams.get('scope');
    const role = String((decoded as any).role || '').toLowerCase();
    const COCKPIT_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin', 'finance_admin', 'recruiter'];

    if (scope === 'all' && COCKPIT_ROLES.includes(role)) {
      const yearStart = new Date(new Date().getFullYear(), 0, 1);
      const referrals = await withSchemaSync(() =>
        db.referral.findMany({
          include: {
            jobPosting: { select: { id: true, title: true, location: true, type: true, status: true } },
            referrerEmployee: {
              select: { id: true, firstName: true, lastName: true, employeeId: true, department: { select: { name: true } } },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 400,
        }), referralSyncOpts(db)
      );

      // Best-effort stage sync: mirror the linked JobApplication status into
      // the referral row (match on job + candidate email) so the cockpit
      // tracks candidates through the live pipeline without manual updates.
      const activeStatuses = ['pending', 'applied', 'interviewed', 'offered'];
      const syncPairs = referrals
        .filter((r: any) => ['pending', 'applied'].includes(r.status))
        .slice(0, 100)
        .map((r: any) => ({ id: r.id, email: r.candidateEmail, jobId: r.jobPostingId }));
      if (syncPairs.length > 0) {
        const apps = await db.jobApplication.findMany({
          where: { OR: syncPairs.map((p: any) => ({ candidateEmail: p.email, jobPostingId: p.jobId })) },
          select: { jobPostingId: true, candidateEmail: true, status: true },
          take: 300,
        }).catch(() => [] as any[]);
        const appMap = new Map(apps.map((a: any) => [`${a.candidateEmail}|${a.jobPostingId}`, a.status]));
        for (const p of syncPairs) {
          const raw = appMap.get(`${p.email}|${p.jobId}`);
          if (!raw) continue;
          // JobApplication vocab: applied | screening | interview | offered | hired | rejected
          const mapped = raw === 'interview' ? 'interviewed' : raw === 'screening' ? 'applied' : raw;
          const referral = referrals.find((r: any) => r.id === p.id) as any;
          if (referral && referral.status !== mapped && ['applied', 'interviewed', 'offered', 'hired', 'rejected'].includes(mapped)) {
            await db.referral.update({
              where: { id: p.id },
              data: { status: mapped, ...(mapped === 'hired' && !referral.hiredAt ? { hiredAt: new Date() } : {}) },
            }).catch(() => null);
            referral.status = mapped;
          }
        }
      }

      const hiredStatuses = ['hired', 'bonus_paid'];
      const active = referrals.filter((r: any) => activeStatuses.includes(r.status));
      const hiredThisYear = referrals.filter((r: any) => hiredStatuses.includes(r.status) && r.hiredAt && new Date(r.hiredAt) >= yearStart);

      // Total tenant hires this year (referral + direct) from JobApplication
      // so the "% of hires via referral" KPI can be computed.
      const hiredApps = await db.jobApplication.findMany({
        where: { status: 'hired', updatedAt: { gte: yearStart } },
        select: { appliedDate: true, updatedAt: true, source: true },
        take: 1000,
      }).catch(() => [] as any[]);
      const totalHires = Math.max(hiredApps.length, hiredThisYear.length);
      const hiredPct = totalHires > 0 ? Math.round((hiredThisYear.length / totalHires) * 100) : 0;

      const payoutRows = referrals.filter((r: any) => hiredStatuses.includes(r.status));
      const pendingBonuses = payoutRows.filter((r: any) => !r.bonusPaidAt);
      const pendingAmount = pendingBonuses.reduce(
        (s: number, r: any) => s + (typeof r.bonusAmount === 'number' ? (r.bonusAmount as number) : 0),
        0
      );

      const avgTthReferral = hiredThisYear.length > 0
        ? Math.round(hiredThisYear.reduce(
            (s: number, r: any) => s + (new Date(r.hiredAt as any).getTime() - new Date(r.createdAt).getTime()) / 86400000,
            0
          ) / hiredThisYear.length)
        : null;
      const directApps = hiredApps.filter((a: any) => a.source !== 'referral');
      const avgTthDirect = directApps.length > 0
        ? Math.round(directApps.reduce(
            (s: number, a: any) => s + (new Date(a.updatedAt).getTime() - new Date(a.appliedDate).getTime()) / 86400000,
            0
          ) / directApps.length)
        : null;

      const employeesReferred = new Set(
        referrals.filter((r: any) => new Date(r.createdAt) >= yearStart).map((r: any) => r.referrerEmployeeId)
      ).size;

      // Referrer leaderboard — ranked by hires; pipeline + earned shown too.
      const byReferrer = new Map<string, { name: string; department: string; hires: number; pipeline: number; earned: number }>();
      for (const r of referrals as any[]) {
        const entry = byReferrer.get(r.referrerEmployeeId) || {
          name: `${r.referrerEmployee?.firstName || ''} ${r.referrerEmployee?.lastName || ''}`.trim() || 'Unknown',
          department: r.referrerEmployee?.department?.name || '',
          hires: 0, pipeline: 0, earned: 0,
        };
        if (hiredStatuses.includes(r.status)) entry.hires += 1;
        if (activeStatuses.includes(r.status)) entry.pipeline += 1;
        if (r.status === 'bonus_paid' && typeof r.bonusAmount === 'number') entry.earned += r.bonusAmount as number;
        byReferrer.set(r.referrerEmployeeId, entry);
      }
      const leaderboard = [...byReferrer.entries()]
        .map(([id, v]) => ({ id, ...v }))
        .sort((a, b) => b.hires - a.hires || b.pipeline - a.pipeline || b.earned - a.earned)
        .slice(0, 5);

      // Referral bonus policy — stored in OfferWorkflowConfig.rules, edited in
      // Workflow Configuration → Offer Approvals & Rules.
      let policy = {
        referralBonusAmount: 40000,
        referralBonusEligibility: 'Senior & above roles',
        referralBonusSplit: 'half_join_half_retention',
        referralRetentionMonths: 6,
        referralPanelExclusion: true,
        referralBonusTiming: 'First payout after joining',
      };
      try {
        const owf = await (db as any).offerWorkflowConfig.findFirst();
        const rulesRaw = owf?.rules ? (typeof owf.rules === 'string' ? JSON.parse(owf.rules) : owf.rules) : null;
        if (rulesRaw) {
          policy = {
            referralBonusAmount: Number(rulesRaw.referralBonusAmount) || 40000,
            referralBonusEligibility: rulesRaw.referralBonusEligibility || 'Senior & above roles',
            referralBonusSplit: rulesRaw.referralBonusSplit || 'half_join_half_retention',
            referralRetentionMonths: Number(rulesRaw.referralRetentionMonths) || 6,
            referralPanelExclusion: rulesRaw.referralPanelExclusion !== false,
            referralBonusTiming: rulesRaw.referralBonusTiming || 'First payout after joining',
          };
        }
      } catch { /* built-in defaults */ }

      return NextResponse.json(
        {
          scope: 'all',
          referrals,
          count: referrals.length,
          stats: {
            active: active.length,
            activeJobs: new Set(active.map((r: any) => r.jobPostingId)).size,
            hiredThisYear: hiredThisYear.length,
            hiredPct,
            bonusesPending: pendingBonuses.filter((r: any) => !r.bonusApprovedAt).length,
            bonusesPendingAmount: pendingAmount,
            avgTthReferral,
            avgTthDirect,
            employeesReferred,
          },
          leaderboard,
          payouts: payoutRows.map((r: any) => ({
            id: r.id,
            candidateName: r.candidateName,
            jobTitle: r.jobPosting?.title || '',
            referrer: `${r.referrerEmployee?.firstName || ''} ${r.referrerEmployee?.lastName || ''}`.trim() || 'Unknown',
            referrerId: r.referrerEmployeeId,
            bonusAmount: r.bonusAmount,
            bonusCurrency: r.bonusCurrency,
            hiredAt: r.hiredAt,
            bonusApprovedAt: r.bonusApprovedAt,
            bonusPaidAt: r.bonusPaidAt,
            payoutRef: r.bonusPayoutRef,
            bonusStatus: r.bonusPaidAt ? 'paid' : r.bonusApprovedAt ? 'approved' : 'pending_approval',
          })),
          policy,
          bonusCurrency: 'INR',
        },
        { headers: corsHeaders() }
      );
    }

    // Resolve the employee record for this user — fail gracefully if
    // they don't have one yet (e.g. admins without an Employee row).
    const employee = await db.employee.findFirst({
      where: { userId: decoded.userId as string },
      select: { id: true },
    });
    if (!employee) {
      // No employee record → return an empty list (still 200) so the UI
      // doesn't crash trying to read .length off the referrals array.
      return NextResponse.json(
        { referrals: [], count: 0, message: 'No employee profile linked to this user.' },
        { headers: corsHeaders() }
      );
    }

    const status = searchParams.get('status');
    const jobId = searchParams.get('jobId');

    const where: Record<string, unknown> = { referrerEmployeeId: employee.id };
    if (status) where.status = status;
    if (jobId) where.jobPostingId = jobId;

    const referrals = await withSchemaSync(() =>
      db.referral.findMany({
        where,
        include: {
          jobPosting: { select: { id: true, title: true, location: true, type: true } },
          referrerEmployee: {
            select: { id: true, firstName: true, lastName: true, employeeId: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }), referralSyncOpts(db)
    );

    // Total bonus earned across this employee's paid-out referrals.
    // Used by the UI to show the "Total Bonus Earned" stat. We compute
    // it from the same dataset to avoid a second round-trip.
    const bonusPaidReferrals = referrals.filter(
      (r) => r.status === 'bonus_paid' && typeof r.bonusAmount === 'number'
    );
    const totalBonusEarned = bonusPaidReferrals.reduce(
      (sum, r) => sum + (r.bonusAmount as number),
      0
    );

    return NextResponse.json(
      {
        referrals,
        count: referrals.length,
        totalBonusEarned,
        bonusCurrency: 'INR',
      },
      { headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Referrals GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error', referrals: [] },
      { status: 500, headers: corsHeaders() }
    );
  }
}

/**
 * POST /api/referrals
 *
 * Create a new referral record. The referrer is ALWAYS the currently
 * authenticated employee — `referrerEmployeeId` is derived from the JWT,
 * never accepted from the request body (would be a privilege escalation
 * otherwise: an employee could attribute referrals to colleagues).
 *
 * Body:
 *   - jobPostingId: string (required)
 *   - candidateName: string (required)
 *   - candidateEmail: string (required)
 *   - candidatePhone: string (optional)
 *   - candidateResume: string (optional — typically a data URL)
 *   - notes: string (optional)
 *   - bonusAmount: number (optional — HR/Admin-set, defaults to null)
 *   - bonusCurrency: string (optional, default 'INR')
 *
 * `trackToken` is auto-generated by Prisma via @default(cuid()).
 */
export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const token = getTokenFromHeaders(request);
    if (!token) {
      return NextResponse.json(
        { error: 'No token provided' },
        { status: 401, headers: corsHeaders() }
      );
    }
    const decoded = await verifyToken(token);
    if (!decoded) {
      return NextResponse.json(
        { error: 'Invalid or expired token' },
        { status: 401, headers: corsHeaders() }
      );
    }

    await ensureSchemaSynced();

    const body = await request.json();
    const {
      jobPostingId,
      candidateName,
      candidateEmail,
      candidatePhone,
      candidateResume,
      notes,
      bonusAmount,
      bonusCurrency,
    } = body || {};

    if (!jobPostingId || typeof jobPostingId !== 'string') {
      return NextResponse.json(
        { error: 'jobPostingId is required' },
        { status: 400, headers: corsHeaders() }
      );
    }
    if (!candidateName || !String(candidateName).trim()) {
      return NextResponse.json(
        { error: 'candidateName is required' },
        { status: 400, headers: corsHeaders() }
      );
    }
    if (
      !candidateEmail ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(candidateEmail))
    ) {
      return NextResponse.json(
        { error: 'A valid candidateEmail is required' },
        { status: 400, headers: corsHeaders() }
      );
    }

    // Resolve the referrer Employee record from the JWT.
    const employee = await db.employee.findFirst({
      where: { userId: decoded.userId as string },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!employee) {
      return NextResponse.json(
        { error: 'Your user account has no linked employee profile. Please contact HR.' },
        { status: 403, headers: corsHeaders() }
      );
    }

    // Verify the job posting actually exists so we don't create orphan referrals.
    const jobPosting = await db.jobPosting.findUnique({
      where: { id: jobPostingId },
      select: { id: true, title: true, status: true },
    });
    if (!jobPosting) {
      return NextResponse.json(
        { error: 'Job posting not found' },
        { status: 404, headers: corsHeaders() }
      );
    }

    // Parse bonusAmount defensively — accept number or numeric string.
    let bonusAmountNum: number | null = null;
    if (bonusAmount !== undefined && bonusAmount !== null && bonusAmount !== '') {
      const parsed = typeof bonusAmount === 'number'
        ? bonusAmount
        : parseFloat(String(bonusAmount));
      if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
        bonusAmountNum = parsed;
      }
    }

    const referral = await withSchemaSync(() =>
      db.referral.create({
        data: {
          jobPostingId,
          referrerEmployeeId: employee.id,
          candidateName: String(candidateName).trim(),
          candidateEmail: String(candidateEmail).toLowerCase().trim(),
          candidatePhone: candidatePhone ? String(candidatePhone).trim() : null,
          candidateResume: candidateResume || null,
          notes: notes ? String(notes) : null,
          bonusAmount: bonusAmountNum,
          bonusCurrency: bonusCurrency || 'INR',
          // trackToken: auto-generated by @default(cuid())
          status: 'pending',
        },
        include: {
          jobPosting: { select: { id: true, title: true } },
          referrerEmployee: {
            select: { id: true, firstName: true, lastName: true, employeeId: true },
          },
        },
      }), referralSyncOpts(db)
    );

    // Best-effort audit log — non-blocking.
    try {
      await db.auditLog.create({
        data: {
          userId: decoded.userId as string,
          action: 'CREATE_REFERRAL',
          module: 'referrals',
          details: `Referred ${candidateName} for "${jobPosting.title}"`,
        },
      });
    } catch {
      // Non-fatal
    }

    // GAP FIX #2: Notify HR/recruiters about the new referral
    try {
      if (decoded.tenantId) {
        const hrUsers = await db.user.findMany({
          where: { tenantId: decoded.tenantId, role: { in: ['hr_admin', 'company_hr_admin', 'admin', 'tenant_admin', 'recruiter'] }, status: 'active' },
          select: { id: true },
        }).catch(() => []);

        if (hrUsers.length > 0) {
          const { dispatchNotification } = await import('@/lib/notification-center');
          await dispatchNotification({
            tenantId: decoded.tenantId as string,
            module: 'recruitment',
            eventKey: 'recruitment.referral.submitted',
            recipients: hrUsers.map(u => ({ userId: u.id })),
            vars: {
              Referrer_Name: `${employee?.firstName || ''} ${employee?.lastName || ''}`.trim() || 'An employee',
              Candidate_Name: candidateName,
              Job_Title: jobPosting?.title || 'a position',
            },
            entity: { type: 'referral', id: referral.id, link: '/referrals' },
          }).catch(() => null);
        }
      }
    } catch { /* non-fatal */ }

    return NextResponse.json(
      { referral, trackToken: referral.trackToken },
      { status: 201, headers: corsHeaders() }
    );
  } catch (error) {
    console.error('Referrals POST error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: corsHeaders() }
    );
  }
}
