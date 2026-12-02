/**
 * POST /api/ai/chat
 *
 * AI assistant endpoint that answers leave-related questions using
 * Cloudflare Workers AI (Llama 3 8B Instruct) with RAG context
 * retrieved from the HRMS database.
 *
 * Flow:
 * 1. Authenticate the user (JWT)
 * 2. Resolve the employee's company/branch/department
 * 3. Fetch their leave types, policies, rules, balances, recent leaves
 *    (and team leave summary for HR/admin)
 * 4. Build a structured context string (the "RAG context")
 * 5. Send the context + question to Cloudflare Llama
 * 6. Return the model's answer
 *
 * Multi-tenant isolation: ALL data is filtered by the employee's company.
 * One company's policies can NEVER appear in another company's AI response.
 *
 * Business logic (balances, eligibility, validation) is computed by the
 * HRMS backend — Llama only explains the retrieved information.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/tenant-db';
import { getAuthInfo } from '@/lib/companyScope';
import { resolveEmployeeContext, fetchLeaveContext, buildContextText } from '@/services/ai/leaveData.service';
import { callLlama, type ChatMessage } from '@/services/ai/llama.service';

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

    // Resolve the employee context from the auth token
    const empCtx = await resolveEmployeeContext(db, auth.userId, auth.role);
    if (!empCtx) {
      return NextResponse.json({
        reply: 'I could not find your employee record in the system. Please contact HR to verify your profile is set up correctly.',
        source: 'fallback',
      }, { headers: corsHeaders() });
    }

    // Only admin/HR roles can access team-wide leave data.
    // Employees asking these questions are told it's only available to HR.
    const isAdmin = ADMIN_ROLES.includes(auth.role);

    // SECURITY: Team leave data is ONLY included for admin/HR roles.
    // Employees NEVER see other employees' leave records — regardless of
    // what they ask. This prevents data leakage across the organisation.
    const includeTeamData = isAdmin;

    // Fetch leave context (team data only for admins/HR)
    const leaveData = await fetchLeaveContext(db, empCtx, {
      includeTeamData,
    });

    // Build the RAG context text
    const contextText = buildContextText(leaveData);

    // Build the system prompt
    const systemPrompt = `You are an AI assistant for the 3Boxes HRMS Leave Module. You help employees and HR staff understand leave policies, balances, and configurations.

CRITICAL RULES:
1. Answer ONLY based on the HRMS data provided in the context below. Do NOT invent leave quotas, dates, eligibility conditions, or policy details.
2. If the information is not in the context, say "I could not find that information in your leave configuration. Please contact HR for assistance."
3. Respect multi-tenant isolation — never reference policies from other companies.
4. For questions about leave balances, use the EXACT numbers from the context (Entitled, Used, Pending, Available).
5. For questions about who took leave (HR/admin queries), use the Team Leave Summary section IF it is present in the context.
6. Be concise and helpful. Use bullet points for lists.
7. If the employee asks about a leave type not listed in their applicable types, explain that it may not be mapped to them and suggest contacting HR.
8. Do NOT perform calculations or validations — those are done by the HRMS backend. If asked "can I apply for X days", explain the policy rules but advise them to use the Apply Leave page which validates automatically.

${isAdmin
  ? `You are assisting an HR/ADMIN user. You can see team-wide leave data in the Team Leave Summary section. Help them understand leave patterns, answer policy questions, and provide summaries of who took leave.`
  : `You are assisting an EMPLOYEE. You can ONLY see YOUR OWN leave types, balances, and policies. You do NOT have access to other employees' leave records. If the user asks "who took leave" or "team leave summary" or any question about OTHER employees' leave, respond: "This information is only available to HR and admin users. Please contact HR for team leave reports." Never share or reference any other employee's leave data.`}

=== HRMS CONTEXT (Live Data) ===
${contextText}
=== END CONTEXT ===`;

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      // Include conversation history (last 6 messages for token budget)
      ...history.slice(-6).map((m: any) => ({
        role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: String(m.content || ''),
      })),
      { role: 'user', content: message },
    ];

    // Call Cloudflare Llama
    const result = await callLlama(messages, { temperature: 0.4, max_tokens: 800 });

    if (result.reply) {
      return NextResponse.json({
        reply: result.reply,
        source: result.source,
        context: {
          employeeName: empCtx.employeeName,
          role: empCtx.role,
          applicableLeaveTypes: leaveData.leaveTypes.length,
          hasBalances: leaveData.balances.length > 0,
          hasTeamData: !!leaveData.teamLeaveSummary,
          teamRecords: leaveData.teamLeaveSummary?.length || 0,
        },
      }, { headers: corsHeaders() });
    }

    // Fallback if Llama failed
    return NextResponse.json({
      reply: `I apologize, I couldn't process your request right now. ${result.error ? `(${result.error})` : ''} Please try again or contact HR directly. Here's what I can see from your profile: You have ${leaveData.leaveTypes.length} applicable leave type(s) and ${leaveData.balances.length} balance record(s) for ${new Date().getFullYear()}.`,
      source: 'fallback',
      error: result.error,
    }, { headers: corsHeaders() });

  } catch (err: any) {
    console.error('[AI chat] Error:', err);
    return NextResponse.json({
      error: 'Failed to process your request',
      detail: err?.message,
    }, { status: 500, headers: corsHeaders() });
  }
}
