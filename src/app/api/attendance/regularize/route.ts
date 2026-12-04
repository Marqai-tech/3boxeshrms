/**
 * Attendance Regularization API — REQ-REG-01, REQ-REG-02, REQ-REG-03
 *
 *  GET  /api/attendance/regularize          — list (employee's own or all for admins)
 *  POST /api/attendance/regularize          — submit a missed-punch regularization
 *  PATCH /api/attendance/regularize/[id]    — approve / reject (manager or HR)
 */
import { requireUser, findEmployeeByEmail, isAdminRole, parseBody, getQuery, ok, fail, OPTIONS } from '@/lib/attendance-leave-api';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { loadWorkflowConfig, buildRequestContext, checkRules, initializeWorkflow } from '@/lib/attendance-workflow';
import { sanitizeMultiLineText } from '@/lib/sanitize';
import { DEFAULT_SHIFT_END, DEFAULT_SHIFT_START, minutesInTimeZone, validatePunchTime } from '@/lib/punch-time-validation';
import { resolveCompanyScope } from '@/lib/companyScope';
import { effectiveBreakMinutes, loadAttendanceBreakPolicy } from '@/lib/attendance-break-rules';
import { findAttendanceForLocalDay } from '@/lib/attendance-day';

export { OPTIONS };

export async function GET(request: Request) {
  const db = await getDb(request);
  const { user, response } = await requireUser(request);
  if (!user) return response;
  try {
    const q = getQuery(request);
    const where: Record<string, unknown> = {};
    if (!isAdminRole(user.role)) {
      const emp = await findEmployeeByEmail(user.email, db);
      if (!emp) return ok({ regularizations: [] });
      where.employeeId = emp.id;
    } else if (q.employeeId) {
      where.employeeId = q.employeeId;
    }
    if (q.status) where.status = q.status;

    const items = await db.attendanceRegularization.findMany({
      where,
      include: { employee: { select: { id: true, firstName: true, lastName: true, employeeId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return ok({ regularizations: items });
  } catch (e: unknown) {
    return fail(e instanceof Error ? e.message : 'Failed to load', 500);
  }
}

export async function POST(request: Request) {
  const db = await getDb(request);
  const { user, response } = await requireUser(request);
  if (!user) return response;
  const body = await parseBody(request);
  if (!body) return fail('Invalid JSON');
  try {

    // ─── BGV view-only gate (2026-12) ───
    // Employees whose background verification is still in process have
    // VIEW-ONLY Leave & Attendance access — no request submission.
    if (!isAdminRole(user.role)) {
      const { getBgvAccessForUser } = await import('@/lib/bgv-access');
      const bgvInfo = await getBgvAccessForUser(db, user.userId || user.id);
      if (bgvInfo.restricted) {
        return fail('Your background verification (BGV) is still in process — Attendance is view-only until BGV is approved.', 403);
      }
    }
    // ─── Resolve the target employee ───
    // Admins (Apply Attendance by HR) may submit on behalf of a selected
    // employee via body.employeeId. Everyone else is always themselves —
    // previously body.employeeId was silently IGNORED, so HR submissions
    // were recorded under the HR's own employee record.
    let emp: { id: string; companyId: string | null; firstName: string; lastName: string } | null = null;
    const onBehalfId = typeof body.employeeId === 'string' ? body.employeeId.trim() : '';
    if (onBehalfId && isAdminRole(user.role)) {
      emp = await db.employee.findUnique({
        where: { id: onBehalfId },
        select: { id: true, companyId: true, firstName: true, lastName: true },
      });
      if (!emp) return fail('Selected employee not found', 404);
    } else {
      if (onBehalfId && !isAdminRole(user.role)) {
        return fail('You can only submit regularization requests for yourself', 403);
      }
      emp = await findEmployeeByEmail(user.email, db);
    }
    if (!emp) return fail('Employee record not found. Please ensure your user account is linked to an employee record.', 404);

    // ─── Task 161: Regularization release window gating ───
    // When HR has started using the release control, employee self-service
    // applications are only accepted while the window is open (released and
    // before the payroll cut-off of the release month). Admins/HR bypass the
    // gate so proxy-apply keeps working. If the window was never released
    // (legacy) regularization behaves exactly as before.
    if (!isAdminRole(user.role)) {
      try {
        const gateTenantId = (user as { tenantId?: string | null }).tenantId || (await resolveCompanyScope(request))?.tenantId;
        if (gateTenantId) {
          const { getRegularizationWindow } = await import('@/lib/regularization-release');
          const win = await getRegularizationWindow(db, gateTenantId);
          if (!win.legacy && !win.open) {
            return fail(
              win.reason === 'past_payroll_cutoff'
                ? 'The regularization window for this payroll cycle closed on the payroll cut-off date. Please contact HR if you still need a correction.'
                : 'The regularization window is currently closed. You will be notified when HR releases it for this cycle.',
              403,
            );
          }
        }
      } catch (gateErr) {
        console.warn('[regularize] window gate check failed (non-fatal):', gateErr);
      }
    }

    const date = new Date(body.date as string);
    const punchType = body.punchType as string;
    const requestedTime = punchType === 'production_shortfall'
      ? new Date(body.date as string)
      : new Date(body.requestedTime as string);
    // ─── Whitespace-only reason guard (user report) ───
    // Validate the RAW input before sanitization: sanitize trims, but callers
    // that prefix the reason (e.g. "[HR] <reason>") would otherwise turn a
    // whitespace-only reason into a non-empty string.
    const rawReason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!rawReason || /^\s+$/.test(String(body.reason ?? ''))) {
      return fail('Reason is required and cannot be empty or whitespace-only', 422);
    }
    const reason = sanitizeMultiLineText(body.reason, 2000);
    if (!punchType || !['check_in', 'check_out', 'break_in', 'break_out', 'production_shortfall'].includes(punchType)) return fail('Invalid punchType');
    if (!reason) return fail('Reason is required');

    // ─── Validate dates ───
    if (isNaN(date.getTime())) return fail('Invalid date format');
    if (punchType !== 'production_shortfall' && isNaN(requestedTime.getTime())) return fail('Invalid requested time format');
    // Future-date guard: the server's UTC "today" lags behind the employee's
    // local day in timezones ahead of UTC (e.g. IST 00:00–05:30). The client
    // therefore sends its local date (clientToday) and either may vouch.
    const serverToday = new Date();
    serverToday.setUTCHours(0, 0, 0, 0);
    const clientTodayKey = typeof body.clientToday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.clientToday)
      ? body.clientToday
      : null;
    const dateKey = date.toISOString().slice(0, 10);
    const isFuture = date > serverToday && (!clientTodayKey || dateKey > clientTodayKey);
    if (isFuture) return fail('Cannot regularize a future date');
    if (punchType !== 'production_shortfall' && requestedTime > new Date()) return fail('Requested time cannot be in the future');

    // A production-hours-shortfall request is only valid when that date's
    // recorded net production is actually below the eight-hour requirement.
    // Check-in/check-out requests remain employee claims and use the normal
    // punch validation below.
    if (punchType === 'production_shortfall') {
      // Task 162: dual-convention day lookup — the biometric sync keys rows
      // at IST midnight, the old exact UTC-midnight equality missed them and
      // production-shortfall requests failed with "No attendance record".
      const attendance = await findAttendanceForLocalDay(db, emp.id, dateKey);
      if (!attendance) {
        return fail('No attendance record exists for this date. Select a date with production hours below 8 hours.', 422);
      }

      let productionHours = attendance.workHours == null ? null : Number(attendance.workHours);
      if (productionHours == null && attendance.checkIn && attendance.checkOut) {
        const grossMinutes = (new Date(attendance.checkOut).getTime() - new Date(attendance.checkIn).getTime()) / 60000;
        const breakMinutes = effectiveBreakMinutes(
          attendance.breakIn ? new Date(attendance.breakIn) : null,
          attendance.breakOut ? new Date(attendance.breakOut) : null,
          new Date(attendance.checkIn),
          new Date(attendance.checkOut), await loadAttendanceBreakPolicy(db),
        );
        productionHours = (grossMinutes - breakMinutes) / 60;
      }
      if (productionHours == null || productionHours >= 8) {
        return fail('Production hours are not short on this date. Select a date with production hours below 8 hours.', 422);
      }
    }

    // Punch type and clock time must fit the shift window and any punch already
    // recorded for that day. Check-in at 8:00 PM is rejected for a day shift.
    {
      let shiftStart = DEFAULT_SHIFT_START;
      let shiftEnd = DEFAULT_SHIFT_END;
      try {
        const policies = await db.attendancePolicyConfig.findMany({
          where: emp.companyId ? { OR: [{ companyId: emp.companyId }, { companyId: null }] } : {},
          select: { companyId: true, shiftStartDefault: true, shiftEndDefault: true },
          take: 20,
        });
        const policy = policies.find(row => row.companyId === emp.companyId) || policies[0];
        if (policy?.shiftStartDefault) shiftStart = policy.shiftStartDefault;
        if (policy?.shiftEndDefault) shiftEnd = policy.shiftEndDefault;
      } catch (policyErr) {
        console.warn('[regularize] shift window lookup failed (using defaults):', policyErr);
      }

      const toHHmm = (value: Date) => {
        const mins = minutesInTimeZone(value);
        return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
      };
      let existingCheckIn: string | null = null;
      let existingCheckOut: string | null = null;
      try {
        const attendance = await findAttendanceForLocalDay<{ checkIn: Date | null; checkOut: Date | null }>(db, emp.id, dateKey);
        if (attendance?.checkIn) existingCheckIn = toHHmm(new Date(attendance.checkIn));
        if (attendance?.checkOut) existingCheckOut = toHHmm(new Date(attendance.checkOut));
      } catch (attendanceErr) {
        console.warn('[regularize] existing punch lookup failed (non-fatal):', attendanceErr);
      }

      if (!['production_shortfall', 'break_in', 'break_out'].includes(punchType)) {
        const punchCheck = validatePunchTime({
          punchType: punchType as 'check_in' | 'check_out',
          time: toHHmm(requestedTime),
          shiftStart,
          shiftEnd,
          existingCheckIn,
          existingCheckOut,
        });
        if (!punchCheck.ok) return fail(punchCheck.error, 422);
      }
    }

    // ─── Duplicate request guard (user report) ───
    // Reject a second PENDING or APPROVED regularization for the same
    // employee + date + punch type. Rejected requests do NOT block resubmission.
    {
      const dayStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const duplicate = await db.attendanceRegularization.findFirst({
        where: {
          employeeId: emp.id,
          punchType,
          status: { in: ['pending', 'approved'] },
          date: { gte: dayStart, lt: dayEnd },
        },
        select: { id: true, status: true, punchType: true },
      });
      if (duplicate) {
        return fail(
          `A ${duplicate.status} regularization request for this date (${punchType === 'check_in' ? 'Check-In' : 'Check-Out'}) already exists. Duplicate requests are not allowed.`,
          409,
        );
      }
    }

    // REQ-REG-03: detect weekend/holiday
    const day = date.getDay();
    const isWeekend = day === 0 || day === 6;
    const holiday = await db.holiday.findFirst({
      where: { date, type: { in: ['public', 'company'] } },
    });
    const isHoliday = !!holiday;

    // ─── Unified Rule Engine enforcement ─────────────────────────────
    // Even though the legacy regularize endpoint writes to its own table
    // (AttendanceRegularization), it must honor the same submission-window
    // and monthly-cap rules configured in the unified AttendanceWorkflowConfig.
    // Rejecting here prevents data that would bypass policy from being created.
    try {
      const { config } = await loadWorkflowConfig(db, emp.companyId || null, 'REGULARIZATION');
      const ctx = await buildRequestContext(db, {
        employeeId: emp.id, requestType: 'REGULARIZATION',
        startDate: date, endDate: date, gatePassType: '', hours: 0,
      });
      const ruleCheck = checkRules(config.rules, ctx, { startDate: date, requestType: 'REGULARIZATION' });
      if (!ruleCheck.ok) return fail(ruleCheck.error!, 422);
    } catch (ruleErr) {
      console.warn('[regularize] rule engine check failed (non-fatal):', ruleErr);
      // Non-fatal — fall through to legacy creation if the rule engine itself errors.
    }

    // REQ-REG-02: AI suggestion based on historical data — find median check-in time
    let aiSuggestedTime: Date | null = null;
    let aiConfidence = 0;
    const historical = await db.attendance.findMany({
      where: { employeeId: emp.id, status: { in: ['present', 'late'] }, checkIn: { not: null } },
      orderBy: { date: 'desc' },
      take: 30,
      select: { checkIn: true },
    });
    if (punchType === 'check_in' && historical.length >= 3) {
      const hours = historical
        .map(h => h.checkIn ? new Date(h.checkIn).getHours() * 60 + new Date(h.checkIn).getMinutes() : null)
        .filter((v): v is number => v !== null)
        .sort((a, b) => a - b);
      const median = hours[Math.floor(hours.length / 2)];
      const suggested = new Date(requestedTime);
      suggested.setHours(Math.floor(median / 60), median % 60, 0, 0);
      aiSuggestedTime = suggested;
      aiConfidence = Math.min(1, historical.length / 30);
    }

    const record = await db.attendanceRegularization.create({
      data: {
        employeeId: emp.id,
        date,
        punchType,
        requestedTime,
        reason,
        aiSuggestedTime,
        aiConfidence,
        isWeekend,
        isHoliday,
        status: 'pending',
      },
    });

    // Bridge the legacy regularization form into the unified Attendance Requests
    // workflow so the assigned reporting manager sees it in Approvals Inbox.
    // The legacy row remains for backward-compatible employee list/actions.
    try {
      const { config, configId } = await loadWorkflowConfig(db, emp.companyId || null, 'REGULARIZATION', {
        employmentType: 'all', branchId: null, departmentId: null, employeeStatus: 'active',
      });
      const workflowRequest = await db.attendanceRequest.create({
        data: {
          companyId: emp.companyId || null,
          employeeId: emp.id,
          requestType: 'REGULARIZATION',
          subtype: null,
          startDate: date,
          endDate: date,
          payload: { punchType, requestedTime: requestedTime.toISOString(), legacyRegularizationId: record.id } as any,
          reason,
          status: 'pending',
          currentLevel: 1,
          monthlyKey: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
          configSnapshot: JSON.stringify({ levels: config.levels, rules: config.rules, configId }),
        },
      });
      await initializeWorkflow(db, workflowRequest.id, emp.id, (user as any).tenantId || null, config, {
        employeeId: emp.id,
        requestType: 'REGULARIZATION',
        startDate: date,
        endDate: date,
        gatePassType: '',
        hours: 0,
      });
    } catch (workflowError) {
      console.warn('[regularize] unified workflow bridge failed:', workflowError);
    }

    // Notify the reporting manager through the central in-app + email dispatcher.
    // HR proxy submissions still use the same approval event, while the employee
    // remains the requested-for employee in the request record.
    try {
      const employee = await db.employee.findUnique({
        where: { id: emp.id },
        select: { userId: true, firstName: true, lastName: true, reportingManager: { select: { userId: true, email: true, firstName: true, lastName: true } } },
      });
      const manager = (employee as any)?.reportingManager;
      const managerUserId = manager?.userId || (manager?.email
        ? (await db.user.findFirst({ where: { email: { equals: manager.email, mode: 'insensitive' } }, select: { id: true } }))?.id
        : null);
      const managerRecipient = managerUserId
        ? { userId: managerUserId }
        : manager?.email
          ? { name: `${(manager as any).firstName || ''} ${(manager as any).lastName || ''}`.trim(), email: manager.email }
          : null;
      const tenantId = (user as any).tenantId || (await resolveCompanyScope(request))?.tenantId;
      const hrUsers = tenantId
        ? await db.user.findMany({
            where: { tenantId, role: { in: ['hr_admin', 'hr', 'admin', 'tenant_admin', 'ceo'] }, status: 'active' },
            select: { id: true, email: true, name: true },
          }).catch(() => [])
        : [];
      const recipients = [
        employee?.userId ? { userId: employee.userId } : null,
        managerRecipient,
        ...hrUsers.map((hr: { id: string; email: string | null; name: string | null }) => ({ userId: hr.id, email: hr.email || undefined, name: hr.name || undefined })),
      ].filter(Boolean) as Array<{ userId?: string; email?: string; name?: string }>;
      if (tenantId && recipients.length) {
        const { dispatchNotification } = await import('@/lib/notification-center');
        await dispatchNotification({
          tenantId,
          module: 'attendance',
          eventKey: 'attendance.request.submitted',
          recipients,
          vars: {
            Employee_Name: `${emp.firstName} ${emp.lastName}`,
            Request_Type: 'Attendance Regularization',
            Request_Date: date.toLocaleDateString('en-IN'),
            Reason: reason,
          },
          entity: { type: 'attendance_regularization', id: record.id, link: '/attendance/regularize' },
        });
      }
    } catch (notificationError) {
      console.warn('[regularize] manager notification failed:', notificationError);
    }
    return ok({ regularization: record }, 201);
  } catch (e: unknown) {
    return fail(e instanceof Error ? e.message : 'Failed to create', 500);
  }
}
