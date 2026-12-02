/**
 * POST /api/ai/chat
 *
 * AI assistant endpoint with intent routing.
 *
 * Most questions are answered deterministically by calling HRMS APIs
 * directly (balances, leave types, leave records, apply leave). The
 * Cloudflare Llama model is only invoked for explanation-type questions
 * that need natural language generation (e.g., "explain the carry-forward
 * rule").
 *
 * Intent routing:
 *   apply_leave      → extract dates + leave type → call POST /api/leave
 *   check_balance    → fetch balances → format deterministically
 *   list_types       → fetch applicable types → format deterministically
 *   who_on_leave     → fetch today's leaves → format deterministically (HR only)
 *   leaves_on_date   → fetch leaves for a date → format deterministically (HR only)
 *   my_leaves        → fetch employee's recent leaves → format deterministically
 *   explain_policy   → fetch rules → send to AI for explanation
 *   general          → send to AI with context
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getAuthInfo } from '@/lib/companyScope';
import { resolveEmployeeContext, fetchLeaveContext, buildContextText } from '@/services/ai/leaveData.service';
import { callLlama, type ChatMessage } from '@/services/ai/llama.service';
import { detectIntent } from '@/services/ai/intentRouter.service';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders() });
}

const ADMIN_ROLES = ['super_admin', 'tenant_admin', 'admin', 'hr_admin', 'ceo', 'manager'];

export async function POST(req: NextRequest) {
  const auth = await getAuthInfo(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders() });
  }

  try {
    const body = await req.json();
    const { message, history = [] } = body;

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return NextResponse.json({ error: 'Message is required' }, { status: 400, headers: corsHeaders() });
    }

    if (message.length > 2000) {
      return NextResponse.json({ error: 'Message too long (max 2000 characters)' }, { status: 400, headers: corsHeaders() });
    }

    const db = await getDb(req);

    // Resolve the employee context
    const empCtx = await resolveEmployeeContext(db, auth.userId, auth.role);
    if (!empCtx) {
      return NextResponse.json({
        reply: 'I could not find your employee record in the system. Please contact HR to verify your profile is set up correctly.',
        source: 'fallback',
      }, { headers: corsHeaders() });
    }

    const isAdmin = ADMIN_ROLES.includes(auth.role);

    // Fetch leave context (team data only for admins/HR)
    const leaveData = await fetchLeaveContext(db, empCtx, { includeTeamData: isAdmin });

    // Detect the intent from the message
    const knownTypes = leaveData.leaveTypes.map((lt: any) => ({ name: lt.name, code: lt.code }));
    const parsed = detectIntent(message, knownTypes, isAdmin);

    // Route to the appropriate handler
    let reply: string;
    let source: 'llama' | 'deterministic' | 'fallback' = 'deterministic';
    let actionTaken: string | undefined;

    switch (parsed.intent) {
      case 'apply_leave':
        const applyResult = await handleApplyLeave(db, req, empCtx, leaveData, parsed);
        reply = applyResult.reply;
        source = applyResult.source;
        actionTaken = applyResult.actionTaken;
        break;

      case 'check_balance':
        reply = handleCheckBalance(leaveData, parsed);
        source = 'deterministic';
        break;

      case 'list_types':
        reply = handleListTypes(leaveData, empCtx);
        source = 'deterministic';
        break;

      case 'who_on_leave':
        if (!isAdmin) {
          reply = 'This information is only available to HR and admin users. Please contact HR for team leave reports.';
          source = 'deterministic';
        } else {
          const todayResult = await handleWhoOnLeave(db, empCtx);
          reply = todayResult;
          source = 'deterministic';
        }
        break;

      case 'leaves_on_date':
        if (!isAdmin) {
          reply = 'This information is only available to HR and admin users. Please contact HR for team leave reports.';
          source = 'deterministic';
        } else {
          reply = await handleLeavesOnDate(db, empCtx, parsed);
          source = 'deterministic';
        }
        break;

      case 'my_leaves':
        reply = handleMyLeaves(leaveData);
        source = 'deterministic';
        break;

      case 'explain_policy':
      case 'general':
      default:
        // For explanation and general questions, call the AI with context
        const contextText = buildContextText(leaveData);
        const systemPrompt = buildSystemPrompt(isAdmin, contextText, parsed.intent);
        const messages: ChatMessage[] = [
          { role: 'system', content: systemPrompt },
          ...history.slice(-6).map((m: any) => ({
            role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
            content: String(m.content || ''),
          })),
          { role: 'user', content: message },
        ];
        const aiResult = await callLlama(messages, { temperature: 0.4, max_tokens: 800 });
        reply = aiResult.reply || `I apologize, I couldn't process your request right now. ${aiResult.error ? `(${aiResult.error})` : ''} Please try again or contact HR directly.`;
        source = aiResult.source;
        break;
    }

    return NextResponse.json({
      reply,
      source,
      intent: parsed.intent,
      actionTaken,
      context: {
        employeeName: empCtx.employeeName,
        role: empCtx.role,
        applicableLeaveTypes: leaveData.leaveTypes.length,
        hasBalances: leaveData.balances.length > 0,
        hasTeamData: !!leaveData.teamLeaveSummary,
        teamRecords: leaveData.teamLeaveSummary?.length || 0,
      },
    }, { headers: corsHeaders() });

  } catch (err: any) {
    console.error('[AI chat] Error:', err);
    return NextResponse.json({
      error: 'Failed to process your request',
      detail: err?.message,
    }, { status: 500, headers: corsHeaders() });
  }
}

// ═══════════════════════════════════════════════════════════════
// Deterministic intent handlers
// ═══════════════════════════════════════════════════════════════

/**
 * Handle apply-leave intent: extract leave type + dates from the message,
 * validate against policy, and call POST /api/leave internally.
 */
async function handleApplyLeave(
  db: any,
  req: NextRequest,
  empCtx: any,
  leaveData: any,
  parsed: any,
): Promise<{ reply: string; source: 'deterministic' | 'fallback'; actionTaken?: string }> {
  // Check if we have the required parameters
  if (!parsed.startDate) {
    return {
      reply: `I can help you apply for leave. Please tell me the leave type and dates. For example:\n\n• "Apply for 2 days casual leave starting tomorrow"\n• "Apply for sick leave from 2026-12-15 to 2026-12-16"\n• "Apply for 1 day earned leave on Dec 20"\n\nYour applicable leave types are: ${leaveData.leaveTypes.map((lt: any) => lt.name).join(', ') || 'none configured'}`,
      source: 'deterministic',
    };
  }

  if (!parsed.leaveTypeName) {
    return {
      reply: `Which leave type would you like to apply for? Your applicable leave types are:\n${leaveData.leaveTypes.map((lt: any) => `• ${lt.name} (${lt.code}) — ${lt.defaultDays} days/year`).join('\n')}\n\nExample: "Apply for 2 days ${leaveData.leaveTypes[0]?.name || 'Casual Leave'} starting tomorrow"`,
      source: 'deterministic',
    };
  }

  // Match the leave type name to the employee's applicable types
  const ltLower = parsed.leaveTypeName.toLowerCase();
  const matchedType = leaveData.leaveTypes.find((lt: any) =>
    lt.name.toLowerCase() === ltLower ||
    lt.name.toLowerCase().includes(ltLower) ||
    lt.code.toLowerCase() === ltLower ||
    ltLower.includes(lt.code.toLowerCase())
  );

  if (!matchedType) {
    return {
      reply: `I couldn't find "${parsed.leaveTypeName}" in your applicable leave types. Your eligible types are:\n${leaveData.leaveTypes.map((lt: any) => `• ${lt.name} (${lt.code})`).join('\n')}\n\nPlease check the leave type name and try again.`,
      source: 'deterministic',
    };
  }

  // Validate against policy rules for this leave type
  const applicableRules = leaveData.rules.filter((r: any) =>
    r.leaveTypeId === matchedType.id && r.status === 'active'
  );

  // Check probation restriction
  const isProbation = (empCtx.employeeStatus || '').toLowerCase().includes('probation');
  const hasProbationRestriction = applicableRules.some((r: any) => r.probationRestriction);
  if (hasProbationRestriction && isProbation) {
    return {
      reply: `I cannot apply for ${matchedType.name} because you are on probation. This leave type is restricted to confirmed employees only. Please choose an unpaid leave type (LOP) or contact HR.`,
      source: 'deterministic',
    };
  }

  // Check minimum days per request
  const minDaysRule = applicableRules.find((r: any) => r.minDaysPerRequest && Number(r.minDaysPerRequest) > 0);
  if (minDaysRule && parsed.days && parsed.days < Number(minDaysRule.minDaysPerRequest)) {
    return {
      reply: `The minimum leave duration for ${matchedType.name} is ${minDaysRule.minDaysPerRequest} day(s) per request. You requested ${parsed.days} day(s). Please adjust your request.`,
      source: 'deterministic',
    };
  }

  // Check maximum days per request
  const maxDaysRule = applicableRules.find((r: any) => r.maxDaysPerRequest && Number(r.maxDaysPerRequest) > 0);
  if (maxDaysRule && parsed.days && parsed.days > Number(maxDaysRule.maxDaysPerRequest)) {
    return {
      reply: `The maximum leave duration for ${matchedType.name} is ${maxDaysRule.maxDaysPerRequest} day(s) per request. You requested ${parsed.days} day(s). Please split your request or contact HR.`,
      source: 'deterministic',
    };
  }

  // Check balance for paid leave types
  if (matchedType.isPaid !== false) {
    const balance = leaveData.balances.find((b: any) => b.leaveType?.id === matchedType.id);
    if (balance) {
      const available = (balance.remaining || 0) - (balance.pending || 0);
      if (parsed.days && parsed.days > available) {
        return {
          reply: `Insufficient leave balance for ${matchedType.name}. You have ${available} day(s) available (Entitled: ${balance.total}, Used: ${balance.used}, Pending: ${balance.pending || 0}). You requested ${parsed.days} day(s). Please choose a different leave type or reduce the duration.`,
          source: 'deterministic',
        };
      }
    }
  }

  // Call POST /api/leave internally to apply the leave
  try {
    const leaveBody: any = {
      leaveTypeId: matchedType.id,
      startDate: parsed.startDate,
      endDate: parsed.endDate || parsed.startDate,
      reason: parsed.reason || `Leave applied via AI Assistant`,
    };

    // Make an internal fetch to the leave POST API
    const baseUrl = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : `http://localhost:3000`;
    const token = req.headers.get('authorization') || '';
    const leaveRes = await fetch(`${baseUrl}/api/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': token,
      },
      body: JSON.stringify(leaveBody),
    });

    const leaveResult = await leaveRes.json();

    if (!leaveRes.ok) {
      return {
        reply: `I tried to apply for ${matchedType.name} from ${parsed.startDate} to ${parsed.endDate || parsed.startDate}, but the request was rejected:\n\n${leaveResult.error || `HTTP ${leaveRes.status}`}\n\nPlease try applying through the Apply Leave page or contact HR.`,
        source: 'deterministic',
        actionTaken: 'apply_failed',
      };
    }

    const days = leaveResult.days || parsed.days || '—';
    return {
      reply: `✅ Leave applied successfully!\n\n• Leave Type: ${matchedType.name} (${matchedType.code})\n• Dates: ${parsed.startDate} to ${parsed.endDate || parsed.startDate}\n• Duration: ${days} working day(s)\n• Status: ${leaveResult.leaveRequest?.status || 'pending'}\n• Reason: ${parsed.reason || 'Leave applied via AI Assistant'}\n\nYour leave request has been submitted and is pending approval. You'll be notified when it's approved or rejected.`,
      source: 'deterministic',
      actionTaken: 'apply_success',
    };
  } catch (err: any) {
    return {
      reply: `I tried to apply for ${matchedType.name} but encountered a technical error: ${err?.message || 'unknown error'}. Please apply through the Apply Leave page.`,
      source: 'fallback',
      actionTaken: 'apply_error',
    };
  }
}

/**
 * Handle check-balance intent: format the employee's leave balances.
 */
function handleCheckBalance(leaveData: any, parsed: any): string {
  const { balances } = leaveData;

  if (balances.length === 0) {
    return `You don't have any leave balance records for ${new Date().getFullYear()}. This may mean your leave policies haven't been configured yet. Please contact HR.`;
  }

  // If a specific leave type was mentioned, show only that
  if (parsed.leaveTypeName) {
    const ltLower = parsed.leaveTypeName.toLowerCase();
    const match = balances.find((b: any) =>
      b.leaveType?.name?.toLowerCase().includes(ltLower) ||
      b.leaveType?.code?.toLowerCase() === ltLower
    );
    if (match) {
      const pending = (match as any).pending || 0;
      return `${match.leaveType.name} Balance (${new Date().getFullYear()}):\n• Entitled: ${match.total} days\n• Used (approved): ${match.used} days\n• Pending: ${pending} days\n• Available: ${match.remaining} days\n• Carry Forward: ${match.carryForward || 0} days`;
    }
    return `I couldn't find a balance for "${parsed.leaveTypeName}". Your leave types are: ${balances.map((b: any) => b.leaveType?.name).join(', ')}.`;
  }

  // Show all balances
  const lines = balances.map((b: any) => {
    const pending = (b as any).pending || 0;
    return `• ${b.leaveType?.name || 'Unknown'}: ${b.remaining} available (Entitled: ${b.total}, Used: ${b.used}, Pending: ${pending})`;
  });
  return `Your Leave Balances (${new Date().getFullYear()}):\n\n${lines.join('\n')}`;
}

/**
 * Handle list-types intent: show the employee's applicable leave types.
 */
function handleListTypes(leaveData: any, empCtx: any): string {
  const { leaveTypes } = leaveData;

  if (leaveTypes.length === 0) {
    return `No leave types are currently mapped to your employee profile. This means your leave policies haven't been configured yet. Please contact HR to assign a leave policy to your profile.`;
  }

  const lines = leaveTypes.map((lt: any) => {
    const paid = lt.isPaid === false ? 'Unpaid (LOP)' : 'Paid';
    return `• ${lt.name} (${lt.code}) — ${lt.defaultDays || 0} days/year, ${paid}${lt.description ? ` — ${lt.description}` : ''}`;
  });
  return `Based on your assigned leave policy, you are eligible for ${leaveTypes.length} leave type(s):\n\n${lines.join('\n')}\n\nThese leave types are fetched from your policy configuration in the Policy table and filtered by your employee profile (company, branch, department, status).`;
}

/**
 * Handle who-on-leave-today intent: fetch employees on approved leave today.
 */
async function handleWhoOnLeave(db: any, empCtx: any): Promise<string> {
  try {
    const today = new Date().toISOString().split('T')[0];
    const rows: any[] = await db.$queryRawUnsafe(
      `SELECT lr."startDate", lr."endDate", lr.status, lr."chargeableDays",
              e."firstName", e."lastName", e."employeeId",
              d.name AS "departmentName",
              lt.name AS "leaveTypeName", lt.code AS "leaveTypeCode"
       FROM "LeaveRequest" lr
       JOIN "Employee" e ON e.id = lr."employeeId"
       LEFT JOIN "Department" d ON d.id = e."departmentId"
       LEFT JOIN "LeaveType" lt ON lt.id = lr."leaveTypeId"
       WHERE e."companyId" = $1
         AND lr.status = 'approved'
         AND lr."startDate" <= CURRENT_DATE
         AND lr."endDate" >= CURRENT_DATE
       ORDER BY e."firstName" ASC`,
      empCtx.companyId,
    );

    if (rows.length === 0) {
      return `No employees are on approved leave today (${today}).`;
    }

    const lines = rows.map((r: any) => {
      const name = `${r.firstName || ''} ${r.lastName || ''}`.trim();
      const dept = r.departmentName || 'No Dept';
      const ltName = r.leaveTypeName || 'Leave';
      const dates = `${new Date(r.startDate).toLocaleDateString()} – ${new Date(r.endDate).toLocaleDateString()}`;
      return `• ${name} (${r.employeeId || '—'}) — ${dept} — ${ltName} — ${dates}`;
    });
    return `Employees on approved leave today (${today}):\n\n${lines.join('\n')}\n\nTotal: ${rows.length} employee(s) on leave.`;
  } catch (err: any) {
    return `I couldn't fetch the team leave data right now: ${err?.message || 'unknown error'}. Please try again.`;
  }
}

/**
 * Handle leaves-on-date intent: fetch leaves for a specific date.
 */
async function handleLeavesOnDate(db: any, empCtx: any, parsed: any): Promise<string> {
  if (!parsed.startDate) {
    return `Please specify a date. For example: "Who took leave on 15 Dec?" or "Leaves on 2026-12-20"`;
  }

  try {
    const dateStr = parsed.startDate;
    const rows: any[] = await db.$queryRawUnsafe(
      `SELECT lr."startDate", lr."endDate", lr.status, lr."chargeableDays", lr.reason,
              e."firstName", e."lastName", e."employeeId",
              d.name AS "departmentName",
              lt.name AS "leaveTypeName", lt.code AS "leaveTypeCode"
       FROM "LeaveRequest" lr
       JOIN "Employee" e ON e.id = lr."employeeId"
       LEFT JOIN "Department" d ON d.id = e."departmentId"
       LEFT JOIN "LeaveType" lt ON lt.id = lr."leaveTypeId"
       WHERE e."companyId" = $1
         AND lr.status IN ('approved', 'pending')
         AND lr."startDate" <= $2
         AND lr."endDate" >= $2
       ORDER BY lr.status DESC, e."firstName" ASC`,
      empCtx.companyId, dateStr,
    );

    if (rows.length === 0) {
      return `No leave records found for ${dateStr}.`;
    }

    const lines = rows.map((r: any) => {
      const name = `${r.firstName || ''} ${r.lastName || ''}`.trim();
      const dept = r.departmentName || 'No Dept';
      const ltName = r.leaveTypeName || 'Leave';
      const dates = `${new Date(r.startDate).toLocaleDateString()} – ${new Date(r.endDate).toLocaleDateString()}`;
      const statusBadge = r.status === 'approved' ? '✅' : '⏳';
      return `${statusBadge} ${name} (${r.employeeId || '—'}) — ${dept} — ${ltName} — ${dates} — ${r.status}`;
    });
    return `Leave records for ${dateStr}:\n\n${lines.join('\n')}\n\nTotal: ${rows.length} record(s).`;
  } catch (err: any) {
    return `I couldn't fetch leave data for ${parsed.startDate}: ${err?.message || 'unknown error'}. Please try again.`;
  }
}

/**
 * Handle my-leaves intent: show the employee's recent leave requests.
 */
function handleMyLeaves(leaveData: any): string {
  const { recentLeaves } = leaveData;

  if (!recentLeaves || recentLeaves.length === 0) {
    return `You have no leave requests on record. You can apply for leave through the Apply Leave page or ask me to apply for you.`;
  }

  const lines = recentLeaves.map((lr: any) => {
    const ltName = lr.leaveType?.name || 'Leave';
    const dates = `${new Date(lr.startDate).toLocaleDateString()} – ${new Date(lr.endDate).toLocaleDateString()}`;
    const days = lr.chargeableDays || '?';
    const statusBadge = lr.status === 'approved' ? '✅' : lr.status === 'pending' ? '⏳' : lr.status === 'rejected' ? '❌' : '⚪';
    return `${statusBadge} ${ltName} — ${dates} (${days} days) — ${lr.status}${lr.reason ? ` — ${lr.reason}` : ''}`;
  });
  return `Your recent leave requests:\n\n${lines.join('\n')}`;
}

/**
 * Build the system prompt for AI-based intents (explain_policy, general).
 */
function buildSystemPrompt(isAdmin: boolean, contextText: string, intent: string): string {
  const intentHint = intent === 'explain_policy'
    ? `\nThe user is asking about a policy rule. Explain it in plain English using the APPLICABLE POLICY RULES section of the context. Be specific about min/max days, carry-forward limits, probation restrictions, and any other relevant rules.`
    : '';

  return `You are an AI assistant for the 3Boxes HRMS Leave Module. You help employees and HR staff understand leave policies, balances, and configurations.

CRITICAL RULES:
1. Answer ONLY based on the HRMS data provided in the context below. Do NOT invent leave quotas, dates, eligibility conditions, or policy details.
2. If the information is not in the context, say "I could not find that information in your leave configuration. Please contact HR for assistance."
3. Respect multi-tenant isolation — never reference policies from other companies.
4. Be concise and helpful. Use bullet points for lists.
5. If the employee asks about a leave type not listed in their applicable types, explain that it may not be mapped to them and suggest contacting HR.
${intentHint}

${isAdmin
  ? `You are assisting an HR/ADMIN user. You can see team-wide leave data.`
  : `You are assisting an EMPLOYEE. You can ONLY see YOUR OWN leave data. If the user asks about other employees' leave, respond: "This information is only available to HR and admin users. Please contact HR for team leave reports."`}

=== HRMS CONTEXT (Live Data) ===
${contextText}
=== END CONTEXT ===`;
}
