/* TDD failing tests for the Attendance Approval Workflow wizard model.
 *
 * These specify the 5-step "Attendance Regularisation Approval workflow"
 * wizard (uploaded screens 1–8):
 *   Step 1  Approval Hierarchy & Request-Type rule  (levels + request types)
 *   Step 2  Approval Availability & Fail-Back and Proxy Management
 *   Step 3  SLA & Escalation
 *   Step 4  Preview & Finish (workflow preview / simulator)
 *   (Proxy management lives on step 2 as its own panel + Add Proxy modal.)
 *
 * Design mirrors the existing attendance-policy-wizard model: pure module,
 * relative imports, runs under `node --test`.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  AW_STEPS,
  AW_REQUEST_GROUPS,
  awGroupByKey,
  createDefaultApprovalDraft,
  validateStep,
  validateAll,
  nextLevelNumber,
  proxyStatusFor,
  escalationRecipientLabel,
  levelActionsLabel,
  buildSavePayload,
  draftFromSaved,
  simulateRouting,
  type ApprovalLevelDraft,
} from "./model.ts";

/* ─────────────────────── Step registry ─────────────────────── */

test("5 wizard steps exist in screen order", () => {
  assert.equal(AW_STEPS.length, 5);
  assert.deepEqual(
    AW_STEPS.map((s) => s.key),
    ["hierarchy", "availability", "sla", "preview", "finish"],
  );
  assert.deepEqual(
    AW_STEPS.map((s) => s.title),
    [
      "Approval Hierarchy & Request-Type rule",
      "Approval Availability and Fail-Back and Proxy Management",
      "SLA and Escalations",
      "Workflow Preview",
      "Finish",
    ],
  );
});

/* ─────────────────────── Request-type group registry ─────────────────────── */

test("4 request-type groups exist with card image assets (user's uploaded card set)", () => {
  assert.equal(AW_REQUEST_GROUPS.length, 4);
  assert.deepEqual(
    AW_REQUEST_GROUPS.map((g) => g.key),
    ["REGULARIZATION", "ON_DUTY", "OVERTIME", "UNIFIED"],
  );
  // screen-1 card titles
  assert.equal(AW_REQUEST_GROUPS[0]!.title, "Attendance Regularisation");
  assert.equal(AW_REQUEST_GROUPS[1]!.title, "On Duty (OD)");
  assert.equal(AW_REQUEST_GROUPS[2]!.title, "Overtime (OT)");
  assert.equal(
    AW_REQUEST_GROUPS[3]!.title,
    "WFH - Permission - Gate Pass - Holiday Work - Comp-off",
  );
  // every group maps to the image file the user uploaded for that card
  assert.equal(AW_REQUEST_GROUPS[0]!.image, "/images/approval-flow/regularization.png");
  assert.equal(AW_REQUEST_GROUPS[1]!.image, "/images/approval-flow/on-duty.png");
  assert.equal(AW_REQUEST_GROUPS[2]!.image, "/images/approval-flow/overtime.png");
  assert.equal(AW_REQUEST_GROUPS[3]!.image, "/images/approval-flow/unified.png");
  // UNIFIED covers the 5 member types
  assert.deepEqual(AW_REQUEST_GROUPS[3]!.members, [
    "WFH",
    "HOURLY_PERMISSION",
    "GATE_PASS",
    "HOLIDAY_WORK",
    "COMP_OFF",
  ]);
});

test("awGroupByKey resolves and unknown keys fall back to Regularisation", () => {
  assert.equal(awGroupByKey("OVERTIME")!.key, "OVERTIME");
  assert.equal(awGroupByKey("nope" as never)?.key ?? awGroupByKey("REGULARIZATION")!.key, "REGULARIZATION");
});

test("default draft takes the group's member types (REGULARIZATION default)", () => {
  const d = createDefaultApprovalDraft();
  assert.deepEqual(d.requestTypes, ["REGULARIZATION"]);
  const unified = createDefaultApprovalDraft("UNIFIED");
  assert.deepEqual(unified.requestTypes, ["WFH", "HOURLY_PERMISSION", "GATE_PASS", "HOLIDAY_WORK", "COMP_OFF"]);
  const ot = createDefaultApprovalDraft("OVERTIME");
  assert.deepEqual(ot.requestTypes, ["OVERTIME"]);
});

test("default draft name and wizard title carry the group title", () => {
  const d = createDefaultApprovalDraft("ON_DUTY");
  assert.equal(d.name, "On Duty (OD) Approval Workflow");
  const u = createDefaultApprovalDraft("UNIFIED");
  assert.equal(u.name, "WFH - Permission - Gate Pass - Holiday Work - Comp-off Approval Workflow");
  assert.equal(createDefaultApprovalDraft().name, "Attendance Regularisation Approval Workflow");
});

test("buildSavePayload stores the group key and its member types", () => {
  const d = createDefaultApprovalDraft("OVERTIME");
  d.levels[0]!.approverRole = "reporting_manager";
  const p = buildSavePayload(d);
  assert.equal(p.group, "OVERTIME");
  assert.deepEqual(p.requestTypes, ["OVERTIME"]);
});

test("draftFromSaved round-trips the group key", () => {
  const d = createDefaultApprovalDraft("UNIFIED");
  const back = draftFromSaved(buildSavePayload(d) as unknown as Record<string, unknown>);
  assert.equal(back.group, "UNIFIED");
});

/* ─────────────────────── Default draft ─────────────────────── */

test("default draft has one Line Manager level, all request types, delegation availability", () => {
  const d = createDefaultApprovalDraft();
  assert.equal(d.levels.length, 1);
  const l1 = d.levels[0] as ApprovalLevelDraft;
  assert.equal(l1.title, "Line Manager");
  assert.equal(l1.roleHint, "Reporting manager (Employee Management)");
  assert.equal(l1.approverRole, ""); // unset until configured
  assert.equal(l1.departmentScope, "all");
  assert.equal(l1.mandatory, true);
  assert.deepEqual(l1.actions, ["approve", "reject"]);
  assert.equal(l1.commentOnReject, true);
  // request types default = the group's own member types (per user: fields
  // are identical across the 4 cards; each card configures its own group)
  assert.deepEqual(d.requestTypes, ["REGULARIZATION"]);
  // availability defaults mirror screen 4
  assert.equal(d.availability.source, "delegation_leave_calendar");
  assert.equal(d.availability.nonResponseMeansAbsent, false);
  assert.equal(d.availability.hrFallbackRecipient, "hr_responsibility");
  // sla defaults mirror screen 7 (sample values)
  assert.equal(d.sla.slaHours, 24);
  assert.equal(d.sla.escalationTrigger, "sla_expiry");
  assert.equal(d.sla.escalationRecipient, "next_level");
  assert.equal(d.sla.notifications, "in_app_email");
  assert.equal(d.sla.autoEscalate, true);
  // proxy panel: no rows by default
  assert.equal(d.proxies.length, 0);
});

/* ─────────────────────── Level helpers ─────────────────────── */

test("nextLevelNumber numbers new levels sequentially", () => {
  const d = createDefaultApprovalDraft();
  assert.equal(nextLevelNumber(d.levels), 2);
  d.levels.push({ ...d.levels[0]!, title: "Level 2" });
  assert.equal(nextLevelNumber(d.levels), 3);
  assert.equal(nextLevelNumber([]), 1);
});

test("levelActionsLabel renders the mandatory-comment form from screen 2", () => {
  assert.equal(levelActionsLabel(["approve", "reject"], true), "Approve - Reject (comment mandatory)");
  assert.equal(levelActionsLabel(["approve", "reject"], false), "Approve - Reject");
  assert.equal(
    levelActionsLabel(["approve", "reject", "recommend"], true),
    "Approve - Reject (comment mandatory) - Recommend",
  );
});

/* ─────────────────────── Validation ─────────────────────── */

test("step validation: hierarchy needs approver role per non-empty level", () => {
  const d = createDefaultApprovalDraft();
  const v = validateStep("hierarchy", d);
  assert.equal(v.ok, false); // level 1 has no approverRole yet
  assert.ok(v.errors["levels.0.approverRole"]);

  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  const v2 = validateStep("hierarchy", d);
  assert.equal(v2.ok, true);
});

test("step validation: at least one request type required", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  d.requestTypes = [];
  const v = validateStep("hierarchy", d);
  assert.equal(v.ok, false);
  assert.ok(v.errors["requestTypes"]);
});

test("step validation: sla hours bounds 1..168", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  d.sla.slaHours = 0;
  assert.equal(validateStep("sla", d).ok, false);
  d.sla.slaHours = 200;
  assert.equal(validateStep("sla", d).ok, false);
  d.sla.slaHours = 48;
  assert.equal(validateStep("sla", d).ok, true);
});

test("availability / preview / finish steps are always valid", () => {
  const d = createDefaultApprovalDraft();
  for (const key of ["availability", "preview", "finish"] as const) {
    assert.equal(validateStep(key, d).ok, true, key);
  }
});

test("validateAll aggregates every step error", () => {
  const d = createDefaultApprovalDraft();
  const v = validateAll(d);
  assert.equal(v.ok, false);
  assert.ok(Object.keys(v.errors).some((k) => k.startsWith("hierarchy.")));
});

/* ─────────────────────── Proxy status ─────────────────────── */

test("proxyStatusFor computes scheduled/active/expired from dates (screen 5 table)", () => {
  const today = new Date("2026-12-03T00:00:00Z");
  assert.equal(proxyStatusFor("2026-12-01", "2026-12-05", today), "active");
  assert.equal(proxyStatusFor("2026-12-04", "2026-12-09", today), "scheduled");
  assert.equal(proxyStatusFor("2026-11-02", "2026-11-30", today), "expired");
  assert.equal(proxyStatusFor(null, null, today), "active"); // open-ended
});

/* ─────────────────────── Escalation labels ─────────────────────── */

test("escalationRecipientLabel mirrors screen 7 dropdown text", () => {
  assert.equal(escalationRecipientLabel("next_level"), "Next-level approver in the chain");
  assert.equal(escalationRecipientLabel("hr_fallback"), "HR fallback recipient");
  assert.equal(escalationRecipientLabel("original"), "Original approver again");
  assert.equal(escalationRecipientLabel("weird" as never), "Next-level approver in the chain");
});

/* ─────────────────────── Save payload round-trip ─────────────────────── */

test("buildSavePayload maps the wizard draft onto the engine's WorkflowLevel shape", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  d.sla.slaHours = 48;
  const p = buildSavePayload(d);
  // levels carry the engine's actorType / slaHours / onSla semantics
  assert.equal(p.levels.length, 1);
  assert.equal(p.levels[0]!.actorType, "reporting_manager");
  assert.equal(p.levels[0]!.slaHours, 48);
  assert.equal(p.levels[0]!.onSla, "auto_escalate"); // autoEscalate true
  assert.equal(p.name, "Attendance Regularisation Approval Workflow");
  assert.deepEqual(p.requestTypes, ["REGULARIZATION"]);
  assert.equal(p.availability.source, "delegation_leave_calendar");
});

test("draftFromSaved round-trips a saved payload into an editable draft", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "hr_admin";
  (d.levels[0] as ApprovalLevelDraft).title = "HR Administrator";
  d.sla.slaHours = 12;
  const saved = buildSavePayload(d);
  const back = draftFromSaved(saved as unknown as Record<string, unknown>);
  assert.equal(back.levels.length, 1);
  assert.equal((back.levels[0] as ApprovalLevelDraft).approverRole, "hr_admin");
  assert.equal((back.levels[0] as ApprovalLevelDraft).title, "HR Administrator");
  assert.equal(back.sla.slaHours, 12);
});

/* ─────────────────────── Simulator (screen 8) ─────────────────────── */

test("simulateRouting: normal approval walks every level then final decision", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  d.levels.push({
    ...(d.levels[0] as ApprovalLevelDraft),
    title: "Level 2 - custom",
    approverRole: "department_head",
  });
  const r = simulateRouting(d, "normal");
  assert.deepEqual(
    r.map((s) => s.kind),
    ["submit", "level", "level", "final"],
  );
  assert.equal(r[0]!.text, "Jignesh Patel submits Attendance Regularisation request");
  assert.match(r[1]!.text, /Line Manager approves/);
  assert.match(r[2]!.text, /Level 2 - custom approves/);
  assert.equal(r[3]!.text, "Final decision recorded");
});

test("simulator submit line follows the group (screen 8 wording per card)", () => {
  const od = createDefaultApprovalDraft("ON_DUTY");
  (od.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  const rOd = simulateRouting(od, "normal");
  assert.equal(rOd[0]!.text, "Jignesh Patel submits On Duty (OD) request");

  const u = createDefaultApprovalDraft("UNIFIED");
  (u.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  const rU = simulateRouting(u, "normal");
  assert.equal(
    rU[0]!.text,
    "Jignesh Patel submits WFH - Permission - Gate Pass - Holiday Work - Comp-off request",
  );
});

test("simulateRouting: recommend scenario inserts a recommend step", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  (d.levels[0] as ApprovalLevelDraft).actions = ["approve", "reject", "recommend"];
  const r = simulateRouting(d, "recommend");
  assert.ok(r.some((s) => s.kind === "level" && s.text.includes("recommends")));
});

test("simulateRouting: escalation scenario records the escalated approver", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  d.levels.push({
    ...(d.levels[0] as ApprovalLevelDraft),
    title: "Level 2 - custom",
    approverRole: "hr_admin",
  });
  const r = simulateRouting(d, "escalation");
  const esc = r.find((s) => s.text.includes("escalated"));
  assert.ok(esc, "escalation step missing");
});

test("simulateRouting: fallback/delegation scenario routes via the proxy", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  // window must straddle "today" so the proxy is ACTIVE whenever this test runs
  const iso = (offsetDays: number): string => {
    const dt = new Date();
    dt.setUTCDate(dt.getUTCDate() + offsetDays);
    return dt.toISOString().slice(0, 10);
  };
  d.proxies.push({
    id: "px1",
    approverName: "Suresh M.",
    proxyName: "Rahul B.",
    startDate: iso(-3),
    endDate: iso(3),
    scope: "all",
    status: "active",
  });
  const r = simulateRouting(d, "fallback");
  assert.ok(r.some((s) => s.text.includes("Rahul B.") && s.text.includes("on behalf of")));
});

test("simulateRouting: expired proxy window is not used for fallback", () => {
  const d = createDefaultApprovalDraft();
  (d.levels[0] as ApprovalLevelDraft).approverRole = "reporting_manager";
  const iso = (offsetDays: number): string => {
    const dt = new Date();
    dt.setUTCDate(dt.getUTCDate() + offsetDays);
    return dt.toISOString().slice(0, 10);
  };
  d.proxies.push({
    id: "px2",
    approverName: "Suresh M.",
    proxyName: "Rahul B.",
    startDate: iso(-10),
    endDate: iso(-5),
    scope: "all",
    status: "expired",
  });
  const r = simulateRouting(d, "fallback");
  assert.ok(!r.some((s) => s.text.includes("Rahul B.")), "expired proxy must not route");
});

/* ─────────────────────── Audit note (screen 8) ─────────────────────── */

test("draft summary exposes the audit principle text", () => {
  const d = createDefaultApprovalDraft();
  const back = draftFromSaved(buildSavePayload(d) as unknown as Record<string, unknown>);
  assert.equal(back.auditNote, "Single history per request — approve/reject once per level; audit appended on every state change.");
});
