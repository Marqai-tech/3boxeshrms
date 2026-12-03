/* Attendance Approval Workflow wizard — pure model (screens 1–8 of the
 * "Attendance approval flow" reference).
 *
 * 5-step wizard for the Attendance Regularisation approval workflow:
 *   1. Approval Hierarchy & Request-Type rule   (levels + covered request types)
 *   2. Approval Availability and Fail-Back and Proxy Management
 *   3. SLA and Escalations
 *   4. Workflow Preview                        (simulator with sample data)
 *   5. Finish
 *
 * The draft maps onto the existing workflow engine
 * (src/lib/attendance-workflow.ts): each wizard level becomes a
 * WorkflowLevel { actorType, slaHours, onSla }, the SLA step becomes the
 * per-level slaHours + escalation behaviour, and availability/proxy mirror
 * the leave module's proxy-delegation semantics.
 *
 * Pure module (relative imports only) so it runs under `node --test`;
 * see ./model.test.ts.
 */

/* ─── step registry (screen order) ─── */

export interface AwStep {
  key: "hierarchy" | "availability" | "sla" | "preview" | "finish";
  title: string;
}

export const AW_STEPS: AwStep[] = [
  { key: "hierarchy", title: "Approval Hierarchy & Request-Type rule" },
  { key: "availability", title: "Approval Availability and Fail-Back and Proxy Management" },
  { key: "sla", title: "SLA and Escalations" },
  { key: "preview", title: "Workflow Preview" },
  { key: "finish", title: "Finish" },
];

/* ─── request-type groups (the 4 cards on screen 1 — the user confirmed the
 * fields are IDENTICAL for all groups; only title, member types and the card
 * image differ. The UNIFIED card covers WFH/Permission/GatePass/HolidayWork/
 * Comp-off.) ─── */

export type AwGroupKey = "REGULARIZATION" | "ON_DUTY" | "OVERTIME" | "UNIFIED";

export interface AwRequestGroup {
  key: AwGroupKey;
  /** card title exactly as on screen 1 */
  title: string;
  /** card description text */
  desc: string;
  /** card image asset (the user's 4 uploaded PNGs) */
  image: string;
  /** engine request types this group covers */
  members: AwRequestType[];
}

export const AW_REQUEST_GROUPS: AwRequestGroup[] = [
  {
    key: "REGULARIZATION",
    title: "Attendance Regularisation",
    desc: "Submit missed punch and attendance correction requests for review and approval.",
    image: "/images/approval-flow/regularization.png",
    members: ["REGULARIZATION"],
  },
  {
    key: "ON_DUTY",
    title: "On Duty (OD)",
    desc: "Request approval for official duty outside the workplace with date and duty details.",
    image: "/images/approval-flow/on-duty.png",
    members: ["ON_DUTY"],
  },
  {
    key: "OVERTIME",
    title: "Overtime (OT)",
    desc: "Submit extra-hours claims for manager review and approval.",
    image: "/images/approval-flow/overtime.png",
    members: ["OVERTIME"],
  },
  {
    key: "UNIFIED",
    title: "WFH - Permission - Gate Pass - Holiday Work - Comp-off",
    desc: "Manage work-from-home, leave permissions, gate passes, holiday work and compensatory off request through a unified approval process.",
    image: "/images/approval-flow/unified.png",
    members: ["WFH", "HOURLY_PERMISSION", "GATE_PASS", "HOLIDAY_WORK", "COMP_OFF"],
  },
];

export function awGroupByKey(key: string): AwRequestGroup {
  return AW_REQUEST_GROUPS.find((g) => g.key === key) ?? AW_REQUEST_GROUPS[0]!;
}

/* legacy flat list kept for the step-1 chips (member types of all groups) */
export const AW_REQUEST_TYPES = [
  { value: "REGULARIZATION", label: "Attendance Regularisation" },
  { value: "ON_DUTY", label: "On Duty (OD)" },
  { value: "OVERTIME", label: "Overtime (OT)" },
  { value: "WFH", label: "WFH - Permission - Gate Pass" },
  { value: "HOURLY_PERMISSION", label: "Hourly Permission" },
  { value: "GATE_PASS", label: "Gate Pass" },
  { value: "HOLIDAY_WORK", label: "Holiday Work" },
  { value: "COMP_OFF", label: "Comp-off" },
] as const;

export type AwRequestType = (typeof AW_REQUEST_TYPES)[number]["value"];

export const AW_LEVEL_ACTIONS = ["approve", "reject", "recommend"] as const;
export type LevelAction = (typeof AW_LEVEL_ACTIONS)[number];

/* ─── level draft (screens 2 + 3) ─── */

export interface ApprovalLevelDraft {
  /** display title, e.g. "Line Manager" / "Level 2 - custom" */
  title: string;
  /** role hint shown under the title, e.g. "Reporting manager (Employee Management)" */
  roleHint: string;
  /** engine actorType once configured (reporting_manager / hr_admin / …) */
  approverRole: string;
  /** organization / company scope of the level ("all" or a company id) */
  organizationId: string;
  /** department scope ("all" or a department id) */
  departmentScope: string;
  /** grade scope ("all" or a grade id) */
  gradeScope: string;
  /** specific approver person (employee id) or "" for the role itself */
  approverPerson: string;
  /** "Required" / "If previous rejected" / … engine: always required for now */
  levelBehaviour: string;
  /** available actions checked in the edit modal */
  actions: LevelAction[];
  /** reject requires a comment (screen 2: "comment mandatory") */
  commentOnReject: boolean;
  /** mandatory level (screen 2 toggle) */
  mandatory: boolean;
}

/* ─── availability draft (screen 4) ─── */

export interface AvailabilityDraft {
  /** where unavailability comes from: delegation + leave calendar */
  source: "delegation_leave_calendar" | "manual_mark_out" | "none";
  /** HR fallback recipient label */
  hrFallbackRecipient: "hr_responsibility" | "specific_hr" | "none";
  /** "Non-response never means absent" checkbox */
  nonResponseMeansAbsent: boolean;
}

/* ─── SLA draft (screen 7) ─── */

export type EscalationRecipient = "next_level" | "hr_fallback" | "original";

export interface SlaDraft {
  /** per-level SLA in hours (screen 7: 24) */
  slaHours: number;
  /** trigger — the sweep already exists in the workflow builder */
  escalationTrigger: "sla_expiry" | "manual" | "none";
  /** who receives the escalation */
  escalationRecipient: EscalationRecipient;
  /** notification channel (client spec) */
  notifications: "in_app_email" | "in_app" | "email" | "none";
  /** auto-escalate on SLA breach (documented requirement) */
  autoEscalate: boolean;
}

/* ─── proxy row (screen 5 table + Add Proxy modal screen 6) ─── */

export interface ProxyDraft {
  id: string;
  approverName: string;
  proxyName: string;
  startDate: string;
  endDate: string;
  /** "all" or "attendance" (scope dropdown on screen 6) */
  scope: string;
  status: "active" | "scheduled" | "expired";
}

/* ─── the whole wizard draft ─── */

export interface ApprovalWorkflowDraft {
  /** which request-type group this wizard configures */
  group: AwGroupKey;
  name: string;
  levels: ApprovalLevelDraft[];
  requestTypes: AwRequestType[];
  availability: AvailabilityDraft;
  sla: SlaDraft;
  proxies: ProxyDraft[];
  /** audit principle shown on screen 8 (documented requirement) */
  auditNote: string;
}

export const AW_AUDIT_NOTE =
  "Single history per request — approve/reject once per level; audit appended on every state change.";

/* ─── defaults ─── */

export function createDefaultApprovalDraft(group: AwGroupKey = "REGULARIZATION"): ApprovalWorkflowDraft {
  const g = awGroupByKey(group);
  return {
    group,
    name: `${g.title} Approval Workflow`,
    levels: [
      {
        title: "Line Manager",
        roleHint: "Reporting manager (Employee Management)",
        approverRole: "",
        organizationId: "",
        departmentScope: "all",
        gradeScope: "all",
        approverPerson: "",
        levelBehaviour: "Required",
        actions: ["approve", "reject"],
        commentOnReject: true,
        mandatory: true,
      },
    ],
    requestTypes: [...g.members],
    availability: {
      source: "delegation_leave_calendar",
      hrFallbackRecipient: "hr_responsibility",
      nonResponseMeansAbsent: false,
    },
    sla: {
      slaHours: 24,
      escalationTrigger: "sla_expiry",
      escalationRecipient: "next_level",
      notifications: "in_app_email",
      autoEscalate: true,
    },
    proxies: [],
    auditNote: AW_AUDIT_NOTE,
  };
}

/* ─── level helpers ─── */

/** Next free level number for the Add-level button — one more than the
 * current level count (levels are displayed 1-based). */
export function nextLevelNumber(levels: ApprovalLevelDraft[]): number {
  return levels.length + 1;
}

/** Screen 2 action line: "Approve - Reject (comment mandatory)". The comment
 * suffix attaches to the Reject word itself, so a Recommend step follows it:
 * "Approve - Reject (comment mandatory) - Recommend". */
export function levelActionsLabel(actions: string[], commentMandatory: boolean): string {
  const words = actions
    .map((a) => {
      const w = String(a).toLowerCase();
      if (w === "approve") return "Approve";
      if (w === "reject") return commentMandatory ? "Reject (comment mandatory)" : "Reject";
      if (w === "recommend") return "Recommend";
      return String(a);
    })
    .filter(Boolean);
  if (words.length === 0) return "—";
  return words.join(" - ");
}

/* ─── proxy status (screen 5 table) ─── */

export function proxyStatusFor(
  start: string | null | undefined,
  end: string | null | undefined,
  asOf: Date = new Date(),
): "active" | "scheduled" | "expired" {
  const day = (v: Date | string | null | undefined): number | null => {
    if (v === null || v === undefined) return null;
    const s = v instanceof Date ? v.toISOString() : String(v);
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s.slice(0, 10) + "T00:00:00Z") : null;
  };
  const today = day(asOf)!;
  const s = day(start);
  const e = day(end);
  if (s !== null && s > today) return "scheduled";
  if (e !== null && e < today) return "expired";
  return "active";
}

/* ─── escalation labels (screen 7 dropdown) ─── */

const ESCALATION_RECIPIENT_LABELS: Record<string, string> = {
  next_level: "Next-level approver in the chain",
  hr_fallback: "HR fallback recipient",
  original: "Original approver again",
};

export function escalationRecipientLabel(v: string): string {
  return ESCALATION_RECIPIENT_LABELS[v] ?? ESCALATION_RECIPIENT_LABELS.next_level!;
}

/* ─── validation ─── */

const intFail = (v: unknown): boolean => v === null || v === undefined || Number.isNaN(Number(v)) || !Number.isFinite(Number(v));

export function validateStep(stepKey: string, d: ApprovalWorkflowDraft): { ok: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const fail = (k: string, msg: string) => {
    errors[k] = msg;
  };

  if (stepKey === "hierarchy") {
    if (!d.levels.length) fail("levels", "At least one approval level is required");
    d.levels.forEach((l, i) => {
      if (!l.title.trim()) fail(`levels.${i}.title`, "Level title is required");
      if (!l.approverRole.trim()) fail(`levels.${i}.approverRole`, "Approver role / name is required");
      if (!l.actions.length) fail(`levels.${i}.actions`, "Select at least one available action");
    });
    if (!d.requestTypes.length) fail("requestTypes", "At least one request type is required");
  }

  if (stepKey === "sla") {
    if (intFail(d.sla.slaHours) || d.sla.slaHours < 1 || d.sla.slaHours > 168) {
      fail("sla.slaHours", "Approval SLA per level must be between 1 and 168 hours");
    }
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateAll(d: ApprovalWorkflowDraft): { ok: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  for (const s of AW_STEPS) {
    const r = validateStep(s.key, d);
    for (const [k, v] of Object.entries(r.errors)) errors[`${s.key}.${k}`] = v;
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

/* ─── save payload → engine shape ─── */

export interface AwSavePayload {
  /** which request-type group this config belongs to */
  group: AwGroupKey;
  name: string;
  /** engine WorkflowLevel-compatible list */
  levels: Array<{
    level: number;
    actorType: string;
    label: string;
    slaHours: number;
    onSla: "none" | "auto_approve" | "auto_escalate";
    scope: { organizationId: string; departmentId: string; gradeId: string; approverPerson: string };
    actions: string[];
    commentOnReject: boolean;
    mandatory: boolean;
  }>;
  requestTypes: string[];
  availability: AvailabilityDraft;
  sla: SlaDraft;
}

export function buildSavePayload(d: ApprovalWorkflowDraft): AwSavePayload {
  return {
    group: d.group,
    name: d.name || `${awGroupByKey(d.group).title} Approval Workflow`,
    levels: d.levels.map((l, i) => ({
      level: i + 1,
      actorType: l.approverRole,
      label: l.title,
      slaHours: d.sla.slaHours,
      // screen 7: auto-escalate on SLA breach re-assigns the pending level
      onSla: d.sla.autoEscalate ? "auto_escalate" : "none",
      scope: {
        organizationId: l.organizationId || "",
        departmentId: l.departmentScope === "all" ? "" : l.departmentScope,
        gradeId: l.gradeScope === "all" ? "" : l.gradeScope,
        approverPerson: l.approverPerson || "",
      },
      actions: [...l.actions],
      commentOnReject: l.commentOnReject,
      mandatory: l.mandatory,
    })),
    requestTypes: [...d.requestTypes],
    availability: { ...d.availability },
    sla: { ...d.sla },
  };
}

export function draftFromSaved(row: Record<string, unknown>): ApprovalWorkflowDraft {
  const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
  const groupKey = str(row.group || row.requestType) as AwGroupKey;
  const d = createDefaultApprovalDraft(
    AW_REQUEST_GROUPS.some((g) => g.key === groupKey) ? groupKey : "REGULARIZATION",
  );
  d.name = str(row.name) || `${awGroupByKey(d.group).title} Approval Workflow`;

  const levels = Array.isArray(row.levels) ? row.levels : [];
  if (levels.length) {
    d.levels = levels.map((raw: Record<string, unknown>) => {
      const scope = (raw.scope ?? {}) as Record<string, unknown>;
      return {
        title: str(raw.label || raw.title) || "Level",
        roleHint: str(raw.roleHint) || "Configured role",
        approverRole: str(raw.actorType || raw.approverRole),
        organizationId: str(scope.organizationId),
        departmentScope: str(scope.departmentId) || "all",
        gradeScope: str(scope.gradeId) || "all",
        approverPerson: str(scope.approverPerson),
        levelBehaviour: str(raw.levelBehaviour) || "Required",
        actions: Array.isArray(raw.actions)
          ? (raw.actions.map(String) as LevelAction[])
          : ["approve", "reject"],
        commentOnReject: raw.commentOnReject !== false,
        mandatory: raw.mandatory !== false,
      };
    });
  }

  const rt = Array.isArray(row.requestTypes) ? row.requestTypes.map(String) : [];
  if (rt.length) d.requestTypes = rt as AwRequestType[];

  const avail = (row.availability ?? {}) as Record<string, unknown>;
  if (avail.source) d.availability.source = avail.source as AvailabilityDraft["source"];
  if (avail.hrFallbackRecipient) d.availability.hrFallbackRecipient = avail.hrFallbackRecipient as AvailabilityDraft["hrFallbackRecipient"];
  if (avail.nonResponseMeansAbsent !== undefined) d.availability.nonResponseMeansAbsent = avail.nonResponseMeansAbsent === true;

  const sla = (row.sla ?? {}) as Record<string, unknown>;
  const slaHours = Number(sla.slaHours);
  if (!intFail(slaHours) && slaHours > 0) d.sla.slaHours = slaHours;
  if (sla.escalationTrigger) d.sla.escalationTrigger = sla.escalationTrigger as SlaDraft["escalationTrigger"];
  if (sla.escalationRecipient) d.sla.escalationRecipient = sla.escalationRecipient as EscalationRecipient;
  if (sla.notifications) d.sla.notifications = sla.notifications as SlaDraft["notifications"];
  if (sla.autoEscalate !== undefined) d.sla.autoEscalate = sla.autoEscalate !== false;

  d.auditNote = str(row.auditNote) || AW_AUDIT_NOTE;
  return d;
}

/* ─── workflow preview / simulator (screen 8) ─── */

export type AwScenario = "normal" | "recommend" | "fallback" | "escalation" | "final";

export const AW_SCENARIOS: { value: AwScenario; label: string }[] = [
  { value: "normal", label: "Normal approval" },
  { value: "recommend", label: "Recommend step" },
  { value: "fallback", label: "Fallback /delegation" },
  { value: "escalation", label: "Escalation" },
  { value: "final", label: "Final decision recorded" },
];

export interface SimStep {
  kind: "submit" | "level" | "note" | "final";
  text: string;
  /** badge text shown on the right of a step (e.g. "AUDIT") */
  badge?: string;
}

/** Sample employees from screen 8 — prototype simulation, sample data. */
export const SIM_EMPLOYEE = "Jignesh Patel";
export const SIM_REQUEST_LABEL = "Attendance Regularisation request";

/** Submit-line label for a group: "<group title> request" (screen 8). */
export function simRequestLabel(group: AwGroupKey): string {
  return `${awGroupByKey(group).title} request`;
}

export function simulateRouting(d: ApprovalWorkflowDraft, scenario: AwScenario, asOf: Date = new Date()): SimStep[] {
  const steps: SimStep[] = [
    { kind: "submit", text: `${SIM_EMPLOYEE} submits ${simRequestLabel(d.group)}` },
  ];

  const activeProxy = d.proxies.find((p) => proxyStatusFor(p.startDate, p.endDate, asOf) === "active");

  d.levels.forEach((l, i) => {
    const last = i === d.levels.length - 1;
    if (scenario === "fallback" && activeProxy && i === 0) {
      steps.push({
        kind: "level",
        text: `${activeProxy.proxyName} approves on behalf of ${activeProxy.approverName}`,
      });
      return;
    }
    if (scenario === "recommend" && l.actions.includes("recommend") && !last) {
      steps.push({ kind: "level", text: `${l.title} recommends to the next level` });
      return;
    }
    if (scenario === "recommend" && l.actions.includes("recommend") && last && d.levels.length === 1) {
      // single recommend-capable level: the recommend step precedes the decision
      steps.push({ kind: "level", text: `${l.title} recommends before approving` });
      return;
    }
    if (scenario === "escalation" && d.sla.autoEscalate) {
      const nextTitle = d.levels[i + 1]?.title ?? "HR fallback";
      steps.push({
        kind: "level",
        text: `${l.title} — SLA expired, escalated to ${nextTitle}`,
        badge: "ESCALATED",
      });
      return;
    }
    steps.push({ kind: "level", text: `${l.title} approves` });
  });

  steps.push({ kind: "final", text: "Final decision recorded", badge: "AUDIT" });
  return steps;
}
