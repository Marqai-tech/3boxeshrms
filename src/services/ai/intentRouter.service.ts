/**
 * Intent Router — parses the user's message, detects the intent, and
 * extracts parameters (dates, leave type names, etc.).
 *
 * The chat API uses this to decide:
 * - Whether to answer deterministically (call HRMS APIs directly)
 * - Or send to the Llama AI for natural language generation
 *
 * Deterministic intents (no AI needed):
 *   apply_leave      → "apply for 2 days casual leave starting tomorrow"
 *   check_balance    → "how many casual leaves do I have?"
 *   list_types       → "what leave types am I eligible for?"
 *   who_on_leave     → "who is on leave today?" (HR only)
 *   leaves_on_date   → "who took leave on 15 Dec?"
 *   my_leaves        → "show my recent leaves"
 *
 * AI intents (need natural language generation):
 *   explain_policy   → "what is the carry-forward rule for earned leave?"
 *   general          → anything else
 */

export type IntentType =
  | 'apply_leave'
  | 'check_balance'
  | 'list_types'
  | 'who_on_leave'
  | 'leaves_on_date'
  | 'my_leaves'
  | 'explain_policy'
  | 'general';

export interface ParsedIntent {
  intent: IntentType;
  /** Leave type name/code extracted from the message (for apply_leave, check_balance) */
  leaveTypeName?: string;
  /** Start date in YYYY-MM-DD format (for apply_leave, leaves_on_date) */
  startDate?: string;
  /** End date in YYYY-MM-DD format (for apply_leave) */
  endDate?: string;
  /** Number of days requested (for apply_leave) */
  days?: number;
  /** Reason extracted from the message (for apply_leave) */
  reason?: string;
  /** Whether the user is asking about today specifically */
  isToday?: boolean;
  /** The original message */
  rawMessage: string;
}

/**
 * Parse a date string from natural language.
 * Handles: today, tomorrow, day after tomorrow, YYYY-MM-DD, DD Mon, Mon DD, next Monday, etc.
 */
function parseDate(text: string): string | null {
  const today = new Date();
  const lower = text.toLowerCase().trim();

  // Relative dates
  if (lower === 'today' || lower === 'this today') {
    return today.toISOString().split('T')[0];
  }
  if (lower === 'tomorrow' || lower === 'tmrw') {
    const d = new Date(today);
    d.setDate(d.getDate() + 1);
    return d.toISOString().split('T')[0];
  }
  if (lower === 'day after tomorrow') {
    const d = new Date(today);
    d.setDate(d.getDate() + 2);
    return d.toISOString().split('T')[0];
  }
  if (lower === 'yesterday') {
    const d = new Date(today);
    d.setDate(d.getDate() - 1);
    return d.toISOString().split('T')[0];
  }

  // "next Monday", "next Friday", etc.
  const nextDayMatch = lower.match(/^next\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/);
  if (nextDayMatch) {
    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const targetDay = dayNames.indexOf(nextDayMatch[1]);
    const d = new Date(today);
    const currentDay = d.getDay();
    let diff = targetDay - currentDay;
    if (diff <= 0) diff += 7; // next week
    d.setDate(d.getDate() + diff);
    return d.toISOString().split('T')[0];
  }

  // ISO format: 2026-12-15
  if (/^\d{4}-\d{2}-\d{2}$/.test(lower)) {
    return lower;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = lower.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const year = dmyMatch[3];
    return `${year}-${month}-${day}`;
  }

  // "15 Dec" or "15 December" or "Dec 15" or "December 15"
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const monthsShort = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  // "15 Dec" / "15 December"
  const dmonMatch = lower.match(/^(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|january|february|march|april|may|june|july|august|september|october|november|december)$/);
  if (dmonMatch) {
    const day = dmonMatch[1].padStart(2, '0');
    const monName = dmonMatch[2];
    const monthIdx = monthsShort.indexOf(monName.slice(0, 3));
    if (monthIdx >= 0) {
      const month = String(monthIdx + 1).padStart(2, '0');
      return `${today.getFullYear()}-${month}-${day}`;
    }
  }

  // "Dec 15" / "December 15"
  const monDMatch = lower.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})$/);
  if (monDMatch) {
    const monName = monDMatch[1];
    const day = monDMatch[2].padStart(2, '0');
    const monthIdx = monthsShort.indexOf(monName.slice(0, 3));
    if (monthIdx >= 0) {
      const month = String(monthIdx + 1).padStart(2, '0');
      return `${today.getFullYear()}-${month}-${day}`;
    }
  }

  return null;
}

/**
 * Extract a leave type name from the message by matching against known leave type names/codes.
 */
function extractLeaveTypeName(message: string, knownTypes: { name: string; code: string }[]): string | null {
  const lower = message.toLowerCase();

  // Check by name first (longer names first to avoid partial matches)
  const sortedTypes = [...knownTypes].sort((a, b) => b.name.length - a.name.length);
  for (const lt of sortedTypes) {
    if (lower.includes(lt.name.toLowerCase())) {
      return lt.name;
    }
  }

  // Check by code (case-insensitive, word-boundary aware)
  for (const lt of sortedTypes) {
    const code = lt.code.toLowerCase();
    if (code && code.length >= 2) {
      // Match "CL", "SL", "LOP" as standalone words
      const codeRegex = new RegExp(`\\b${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (codeRegex.test(message)) {
        return lt.name;
      }
    }
  }

  // Common synonyms
  const synonyms: Record<string, string[]> = {
    'casual': ['casual leave', 'cl'],
    'sick': ['sick leave', 'sl', 'medical leave'],
    'earned': ['earned leave', 'el', 'pl', 'privilege leave'],
    'loss of pay': ['lop', 'loss of pay', 'unpaid leave', 'leave without pay'],
    'maternity': ['maternity leave', 'ml'],
    'paternity': ['paternity leave'],
    'comp off': ['comp off', 'comp-off', 'compensatory off', 'co'],
    'work from home': ['wfh', 'work from home'],
  };

  for (const [canonical, syns] of Object.entries(synonyms)) {
    for (const syn of syns) {
      if (lower.includes(syn)) {
        // Match to a known type
        const match = knownTypes.find(lt =>
          lt.name.toLowerCase().includes(canonical) ||
          lt.code.toLowerCase() === syn
        );
        if (match) return match.name;
        // If no match in known types, return the canonical name
        return canonical + ' leave';
      }
    }
  }

  return null;
}

/**
 * Extract a date range from the message.
 * Handles: "from X to Y", "X to Y", "starting X for N days", "X for N days"
 */
function extractDateRange(message: string): { startDate?: string; endDate?: string; days?: number } {
  const lower = message.toLowerCase();

  // "for N days" or "N days"
  const daysMatch = lower.match(/(\d+(?:\.\d+)?)\s*days?/);
  const days = daysMatch ? parseFloat(daysMatch[1]) : undefined;

  // "from X to Y" or "X to Y"
  const rangeMatch = message.match(/(?:from\s+)?(.+?)\s+to\s+(.+)/i);
  if (rangeMatch) {
    const start = parseDate(rangeMatch[1].trim());
    const end = parseDate(rangeMatch[2].trim());
    if (start && end) {
      return { startDate: start, endDate: end };
    }
    // If only start parsed and days given, compute end
    if (start && days) {
      const endD = new Date(start);
      endD.setDate(endD.getDate() + Math.ceil(days) - 1);
      return { startDate: start, endDate: endD.toISOString().split('T')[0], days };
    }
  }

  // "starting X" / "from X" + "for N days"
  const startMatch = message.match(/(?:starting|from|on)\s+(.+?)(?:\s+for\s+|\s+due\s+to|$)/i);
  if (startMatch) {
    const start = parseDate(startMatch[1].trim());
    if (start) {
      if (days) {
        const endD = new Date(start);
        endD.setDate(endD.getDate() + Math.ceil(days) - 1);
        return { startDate: start, endDate: endD.toISOString().split('T')[0], days };
      }
      // Single day leave
      return { startDate: start, endDate: start };
    }
  }

  // "today", "tomorrow" as standalone dates
  if (lower.includes('today')) {
    const today = new Date().toISOString().split('T')[0];
    if (days) {
      const endD = new Date(today);
      endD.setDate(endD.getDate() + Math.ceil(days) - 1);
      return { startDate: today, endDate: endD.toISOString().split('T')[0], days };
    }
    return { startDate: today, endDate: today };
  }
  if (lower.includes('tomorrow') || lower.includes('tmrw')) {
    const tmrw = new Date();
    tmrw.setDate(tmrw.getDate() + 1);
    const tmrwStr = tmrw.toISOString().split('T')[0];
    if (days) {
      const endD = new Date(tmrw);
      endD.setDate(endD.getDate() + Math.ceil(days) - 1);
      return { startDate: tmrwStr, endDate: endD.toISOString().split('T')[0], days };
    }
    return { startDate: tmrwStr, endDate: tmrwStr };
  }

  // Try parsing any date-like string in the message
  const words = message.split(/\s+/);
  for (const w of words) {
    const cleanWord = w.replace(/[,.]/g, '');
    const parsed = parseDate(cleanWord);
    if (parsed) {
      if (days) {
        const endD = new Date(parsed);
        endD.setDate(endD.getDate() + Math.ceil(days) - 1);
        return { startDate: parsed, endDate: endD.toISOString().split('T')[0], days };
      }
      return { startDate: parsed, endDate: parsed };
    }
  }

  return {};
}

/**
 * Detect the intent from the user's message.
 */
export function detectIntent(
  message: string,
  knownLeaveTypes: { name: string; code: string }[],
  isAdmin: boolean,
): ParsedIntent {
  const lower = message.toLowerCase().trim();
  const rawMessage = message;

  // Apply leave: "apply for", "apply leave", "request leave", "take leave", "I want to apply"
  if (
    /\b(?:apply|request|take|want)\b.*\bleave\b/i.test(message) ||
    /\bleave\b.*\b(?:apply|request)\b/i.test(message) ||
    /^apply\s+(?:for\s+)?(?:\d+\s+days?\s+)?(?:casual|sick|earned|lop|loss|maternity|paternity|comp|wfh)/i.test(lower)
  ) {
    const leaveTypeName = extractLeaveTypeName(message, knownLeaveTypes) || undefined;
    const dateRange = extractDateRange(message);
    const reasonMatch = message.match(/(?:reason|because|due to)\s*[:\-]?\s*(.+)/i);
    return {
      intent: 'apply_leave',
      leaveTypeName,
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      days: dateRange.days,
      reason: reasonMatch?.[1]?.trim(),
      rawMessage,
    };
  }

  // Check balance: "how many", "balance", "remaining", "how much leave"
  if (
    /\b(?:how many|how much|balance|remaining|left|available)\b/i.test(message) &&
    /\b(?:leave|day|casual|sick|earned|lop|cl|sl|el)\b/i.test(lower)
  ) {
    const leaveTypeName = extractLeaveTypeName(message, knownLeaveTypes) || undefined;
    return { intent: 'check_balance', leaveTypeName, rawMessage };
  }

  // List leave types: "what leave types", "eligible", "which leaves can I apply"
  if (
    /\b(?:what|which|list)\b.*\bleave\s*types?\b/i.test(message) ||
    /\beligible\b.*\bleave\b/i.test(message) ||
    /\bwhich\s+leaves?\s+(?:can|do)\s+i\b/i.test(lower) ||
    /\bwhat\s+leaves?\s+(?:can|do)\s+i\b/i.test(lower)
  ) {
    return { intent: 'list_types', rawMessage };
  }

  // Who is on leave today / on a specific date
  if (
    /\bwho\b.*\b(?:on|took|has)\s+leave\b/i.test(message) ||
    /\bon\s+leave\s+(?:today|tomorrow)/i.test(lower) ||
    /\bwho\s+(?:is|are)\s+on\s+leave\b/i.test(lower) ||
    /\bemployees?\s+on\s+leave\b/i.test(lower)
  ) {
    // Check if asking about today
    const isToday = /\btoday\b/i.test(message);
    // Try to extract a specific date
    if (!isToday) {
      const dateRange = extractDateRange(message);
      return {
        intent: 'leaves_on_date',
        startDate: dateRange.startDate,
        isToday: false,
        rawMessage,
      };
    }
    return { intent: 'who_on_leave', isToday: true, rawMessage };
  }

  // My leaves: "my leaves", "my leave history", "show my leaves", "my recent leaves"
  if (
    /\b(?:my|show|view)\b.*\bleave(?:s)?\b/i.test(message) &&
    !/\b(?:apply|request|take)\b/i.test(lower)
  ) {
    return { intent: 'my_leaves', rawMessage };
  }

  // Explain policy: "carry forward", "probation", "minimum days", "encashment", "policy rule"
  if (
    /\b(?:carry\s*forward|probation|minimum\s+days?|encashment|policy\s+rule|notice\s+period|max\s+days?|approval)\b/i.test(message) ||
    /\bwhat\s+is\s+the\s+rule\b/i.test(lower) ||
    /\bhow\s+does\s+.*\s+work\b/i.test(lower)
  ) {
    const leaveTypeName = extractLeaveTypeName(message, knownLeaveTypes) || undefined;
    return { intent: 'explain_policy', leaveTypeName, rawMessage };
  }

  return { intent: 'general', rawMessage };
}
