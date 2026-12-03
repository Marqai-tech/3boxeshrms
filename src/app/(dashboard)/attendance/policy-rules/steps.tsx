'use client';

/* The 8 wizard step bodies — fields, defaults, helper texts, option sets and
 * toggle descriptions cloned from the uploaded screen specification, then
 * revised per the user's change list 1-8 (see model.ts Revision 2).
 * All field values live in the tested PolicyDraft model; this file is layout
 * plus event wiring only. */

import {
  OPTION_SETS,
  minutesToHoursDisplay,
  hoursInputToMinutes,
  summarizeForReview,
  type PolicyDraft,
} from '@/lib/attendance-policy-wizard/model';
import {
  Card, Field, TextInput, TextArea, NumberInput, SelectInput, Segmented,
  ToggleRow, DayToggleChips, DocumentField, FieldLabelToggle,
} from './fields';

export interface ScopeOptions {
  locations: { value: string; label: string }[];
  departments: { value: string; label: string }[];
  shifts: { value: string; label: string }[];
  employees: { value: string; label: string }[];
}

export interface StepProps {
  draft: PolicyDraft;
  set: (path: string, value: unknown) => void;
  errors: Record<string, string>;
  scope: ScopeOptions;
}

const opts = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));
const num = (s: string): number | null => {
  const n = Number(s);
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
};

/* unit-aware number field: draft stores MINUTES, the segmented unit only
 * changes what the user sees and types (480 min ↔ 8 hours). */
function UnitNumberField({
  stepProps,
  path,
  unit,
  label,
  required,
  helper,
}: {
  stepProps: StepProps;
  path: string;
  unit: 'minutes' | 'hours';
  label: string;
  required?: boolean;
  helper?: string;
}) {
  const { draft, set, errors } = stepProps;
  const minutes = Number(
    path.split('.').reduce<unknown>((acc, k) => (acc as Record<string, unknown>)?.[k], draft)
  );
  const value = unit === 'hours' ? minutesToHoursDisplay(minutes) : String(minutes ?? '');
  const parse = unit === 'hours' ? hoursInputToMinutes : num;
  const err = errors[path.split('.').pop() as string];
  return (
    <Field label={label} required={required} helper={helper} error={err}>
      <NumberInput
        value={value}
        parse={parse}
        onCommit={(n) => set(path, n)}
        error={!!err}
      />
    </Field>
  );
}

/* ─────────────── Step 1 — Policy Information (change 1) ─────────────── */
export function StepPolicyInfo(p: StepProps) {
  const { draft, set, errors } = p;
  return (
    <Card
      title="Policy information"
      description="Identity of this policy version. Every save creates a new immutable version — earlier versions are kept for audit and never overwritten."
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field label="Policy code" helper="Auto-assigned (APR-001) when left blank.">
          <TextInput
            value={draft.policyCode}
            onChange={(v) => set('policyCode', v)}
            placeholder="APR-001"
          />
        </Field>
        <Field label="Version" helper="Bumped automatically when this version already exists.">
          <TextInput value={draft.version} onChange={(v) => set('version', v)} placeholder="v1" />
        </Field>
        <Field label="Policy name" required error={errors.name}>
          <TextInput
            value={draft.name}
            onChange={(v) => set('name', v)}
            placeholder="e.g. Late Coming & OT Policy"
            error={!!errors.name}
          />
        </Field>
        <Field label="Policy status" required>
          <SelectInput
            value={draft.policyStatus}
            onChange={(v) => set('policyStatus', v)}
            options={opts(OPTION_SETS.policyStatus)}
          />
        </Field>
        <Field
          label="Effective from"
          required
          error={errors.effectiveFrom}
          helper="Attendance on or after this date uses this version."
        >
          <TextInput
            type="date"
            value={draft.effectiveFrom}
            onChange={(v) => set('effectiveFrom', v)}
            error={!!errors.effectiveFrom}
          />
        </Field>
        <Field label="Effective to" error={errors.effectiveTo} helper="Leave blank for open-ended.">
          <TextInput
            type="date"
            value={draft.effectiveTo}
            onChange={(v) => set('effectiveTo', v)}
            error={!!errors.effectiveTo}
          />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Description">
          <TextArea
            value={draft.description}
            onChange={(v) => set('description', v)}
            placeholder="Summarise the rule in plain words, e.g. grace, late marks, half-day and OT behaviour."
          />
        </Field>
      </div>
      <div className="mt-4">
        {/* change 1: document upload is mandatory */}
        <Field label="Policy document" required error={errors.document} helper="Attach the full policy document (PDF / Word) — required before continuing.">
          <DocumentField
            document={draft.document}
            onPick={(f) => set('document', { name: f.name, size: f.size })}
            onRemove={() => set('document', null)}
          />
        </Field>
      </div>
    </Card>
  );
}

/* ─────────────── Step 2 — Policy applicability (change 2) ─────────────── */
export function StepApplicability(p: StepProps) {
  const { draft, set, errors, scope } = p;
  return (
    <Card
      title="Policy applicability"
      description="Choose who this policy applies to. A toggle-on field is mandatory, applied in the policy rules and used to validate employee behaviour; a toggle-off field is disabled. The most specific matching scope is applied to an employee."
      badge="most-specific scope wins"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* change 2: Organisation / company field removed (resolved server-side) */}
        {/* change 2: renamed + required-toggle */}
        <div>
          <FieldLabelToggle
            label="Branch/Location"
            checked={draft.scope.branchRequired}
            onChange={() => set('scope.branchRequired', !draft.scope.branchRequired)}
          />
          <SelectInput
            value={draft.scope.locationId}
            onChange={(v) => set('scope.locationId', v)}
            options={scope.locations}
            disabled={!draft.scope.branchRequired}
            error={!!errors.locationId}
          />
          {errors.locationId ? (
            <p className="text-xs text-red-600 mt-1">{errors.locationId}</p>
          ) : (
            <p className="text-xs text-slate-400 mt-1">
              {draft.scope.branchRequired ? 'Applied in rule validation.' : 'Disabled — all branches.'}
            </p>
          )}
        </div>
        <Field label="Employment type" required error={errors.employmentType} helper="Mandatory — applied in rule validation.">
          <SelectInput
            value={draft.scope.employmentType}
            onChange={(v) => set('scope.employmentType', v)}
            options={opts(OPTION_SETS.employmentType)}
            error={!!errors.employmentType}
          />
        </Field>
        {/* change 2: required-toggle */}
        <div>
          <FieldLabelToggle
            label="Department"
            checked={draft.scope.departmentRequired}
            onChange={() => set('scope.departmentRequired', !draft.scope.departmentRequired)}
          />
          <SelectInput
            value={draft.scope.departmentId}
            onChange={(v) => set('scope.departmentId', v)}
            options={scope.departments}
            disabled={!draft.scope.departmentRequired}
            error={!!errors.departmentId}
          />
          {errors.departmentId ? (
            <p className="text-xs text-red-600 mt-1">{errors.departmentId}</p>
          ) : (
            <p className="text-xs text-slate-400 mt-1">
              {draft.scope.departmentRequired ? 'Applied in rule validation.' : 'Disabled — all departments.'}
            </p>
          )}
        </div>
        {/* change 2: renamed + required-toggle */}
        <div>
          <FieldLabelToggle
            label="Grade"
            checked={draft.scope.gradeRequired}
            onChange={() => set('scope.gradeRequired', !draft.scope.gradeRequired)}
          />
          <SelectInput
            value={draft.scope.gradeCategory}
            onChange={(v) => set('scope.gradeCategory', v)}
            options={opts(OPTION_SETS.gradeCategory)}
            disabled={!draft.scope.gradeRequired}
            error={!!errors.gradeCategory}
          />
          {errors.gradeCategory ? (
            <p className="text-xs text-red-600 mt-1">{errors.gradeCategory}</p>
          ) : (
            <p className="text-xs text-slate-400 mt-1">
              {draft.scope.gradeRequired ? 'Applied in rule validation.' : 'Disabled — all grades.'}
            </p>
          )}
        </div>
        {/* change 2: mandatory */}
        <Field label="Shift" required error={errors.shiftId} helper="Mandatory — applied in rule validation.">
          <SelectInput
            value={draft.scope.shiftId}
            onChange={(v) => set('scope.shiftId', v)}
            options={scope.shifts}
            error={!!errors.shiftId}
          />
        </Field>
        <Field
          label="Employee exception (optional)"
          helper="An employee-level policy overrides every other scope."
        >
          <SelectInput
            value={draft.scope.employeeExceptionId}
            onChange={(v) => set('scope.employeeExceptionId', v)}
            options={scope.employees}
          />
        </Field>
      </div>
    </Card>
  );
}

/* ─────────────── Step 3 — Grace, Late and Early Logs (change 3) ─────────────── */
export function StepGraceLate(p: StepProps) {
  const { draft, set, errors } = p;
  const unit = draft.graceLate.timeUnit;
  const ul = (m: string) => (unit === 'hours' ? m + ' (hours)' : m + ' (minutes)');
  return (
    <Card
      title="Grace, Late and Early Logs"
      description="Shift start time is 09:00 with 5 minutes grace period. 09:05 is normal, 09:06-09:20 is a late mark allowed 4 times/month. 5th late converts the previous 4 plus the new one to half day. 09:21 onward is half day. Early logins and early logouts are validated in the section below."
    >
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* change 3: Work Timing segmented control, as in Working Hours */}
        <Field label="Work Timing">
          <Segmented
            value={unit}
            onChange={(v) => set('graceLate.timeUnit', v)}
            options={[
              { value: 'hours', label: 'Hours' },
              { value: 'minutes', label: 'Minutes' },
            ]}
          />
        </Field>
        <UnitNumberField
          stepProps={p}
          path="graceLate.gracePeriodMinutes"
          unit={unit}
          label={ul('Grace period')}
          required
        />
        <UnitNumberField
          stepProps={p}
          path="graceLate.lateMarkWindowMinutes"
          unit={unit}
          label={ul('Late mark window after start')}
          required
        />
        <Field
          label="Allowed late count"
          required
          error={errors.allowedLateCount}
          helper="Up to 4 late markings per month."
        >
          <NumberInput
            value={String(draft.graceLate.allowedLateCount ?? '')}
            parse={num}
            onCommit={(n) => set('graceLate.allowedLateCount', n)}
            error={!!errors.allowedLateCount}
          />
        </Field>
        <Field label="Deduction action on violation" required>
          <SelectInput
            value={draft.graceLate.deductionAction}
            onChange={(v) => set('graceLate.deductionAction', v)}
            options={opts(OPTION_SETS.deductionAction)}
          />
        </Field>
        <UnitNumberField
          stepProps={p}
          path="graceLate.halfDayIfLateBeyondMinutes"
          unit={unit}
          label={ul('Half-day if late beyond')}
          helper="09:21 is treated as half day."
        />
        <Field label="Special approval outcome">
          <SelectInput
            value={draft.graceLate.specialApprovalOutcome}
            onChange={(v) => set('graceLate.specialApprovalOutcome', v)}
            options={opts(OPTION_SETS.specialApprovalOutcome)}
          />
        </Field>
        <Field label="Notify employee with affected dates">
          <SelectInput
            value={draft.graceLate.notifyEmployee}
            onChange={(v) => set('graceLate.notifyEmployee', v)}
            options={opts(OPTION_SETS.notifyEmployee)}
          />
        </Field>
      </div>
      <div className="mt-4 space-y-3">
        <ToggleRow
          label="Convert all late marks in the window on breach"
          description="On the 5th late, the previous 4 late marks plus the new one are all converted — half day deduction applies to every late mark."
          checked={draft.graceLate.convertAllOnBreach}
          onChange={() => set('graceLate.convertAllOnBreach', !draft.graceLate.convertAllOnBreach)}
        />
        <ToggleRow
          label="Exempt Tour / OD entries from late marks"
          description="In the case of tour or OD, late marks will not be applicable."
          checked={draft.graceLate.exemptTourOd}
          onChange={() => set('graceLate.exemptTourOd', !draft.graceLate.exemptTourOd)}
        />
      </div>

      {/* change 3 — Early login and out section */}
      <div className="mt-6 pt-6 border-t border-slate-200">
        <h3 className="text-sm font-semibold text-slate-800 mb-1">Early login and out</h3>
        <p className="text-xs text-slate-500 mb-4">
          Validation for punches earlier than the shift window: how early logins are counted, and
          what happens when an employee logs out before the policy out time.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <UnitNumberField
            stepProps={p}
            path="early.earlyLoginBufferMinutes"
            unit={unit}
            label={ul('Early login buffer')}
            required
            helper="Punches this early before shift start are early logins."
          />
          <Field label="Early login action" required>
            <SelectInput
              value={draft.early.earlyLoginAction}
              onChange={(v) => set('early.earlyLoginAction', v)}
              options={opts(OPTION_SETS.earlyLoginAction)}
            />
          </Field>
          <UnitNumberField
            stepProps={p}
            path="early.earlyLogoutBufferMinutes"
            unit={unit}
            label={ul('Early logout buffer')}
            required
            helper="Logging out earlier than policy out time minus this buffer."
          />
          <Field label="Early logout action" required>
            <SelectInput
              value={draft.early.earlyLogoutAction}
              onChange={(v) => set('early.earlyLogoutAction', v)}
              options={opts(OPTION_SETS.earlyLogoutAction)}
            />
          </Field>
        </div>
        <div className="mt-4">
          <ToggleRow
            label="Ignore early punches for overtime"
            description="Work done before shift start never counts as overtime (early time is validated here, not paid)."
            checked={draft.early.ignoreEarlyPunchForOt}
            onChange={() => set('early.ignoreEarlyPunchForOt', !draft.early.ignoreEarlyPunchForOt)}
          />
        </div>
      </div>
    </Card>
  );
}

/* ─────────────── Step 4 — Working hours and Evaluation (change 4) ─────────────── */
export function StepWorkingHours(p: StepProps) {
  const { draft, set } = p;
  const unit = draft.workingHours.timeUnit;
  return (
    <Card
      title="Working Hours & Evaluation"
      description="This step defines full-day/half-day thresholds, lunch break treatment, and attendance punch evaluation."
    >
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Field label="Work Timing">
          <Segmented
            value={unit}
            onChange={(v) => set('workingHours.timeUnit', v)}
            options={[
              { value: 'hours', label: 'Hours' },
              { value: 'minutes', label: 'Minutes' },
            ]}
          />
        </Field>
        <UnitNumberField
          stepProps={p}
          path="workingHours.minFullDayMinutes"
          unit={unit}
          label={unit === 'hours' ? 'Minimum full-day (hours)' : 'Minimum full-day (minutes)'}
          required
        />
        <UnitNumberField
          stepProps={p}
          path="workingHours.halfDayMinutes"
          unit={unit}
          label={unit === 'hours' ? 'Half-day threshold (hours)' : 'Half-day threshold (minutes)'}
          required
        />
        <div>
          {/* change 4: renamed to Lunch Break(Minutes) */}
          <Field label="Lunch Break(Minutes)" required helper="Fixed daily lunch break duration.">
            <NumberInput
              value={String(draft.workingHours.policyBreakMinutes ?? '')}
              parse={num}
              onCommit={(n) => set('workingHours.policyBreakMinutes', n)}
            />
          </Field>
          {/* change 4: Included / Excluded radio — is the break part of working hours */}
          <div className="flex items-center gap-4 mt-2">
            {(['Included', 'Excluded'] as const).map((t) => (
              <label key={t} className="flex items-center gap-1.5 text-sm text-slate-600">
                <input
                  type="radio"
                  name="break-type"
                  checked={draft.workingHours.breakType === t}
                  onChange={() => set('workingHours.breakType', t)}
                  className="accent-emerald-600"
                />
                {t}
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {draft.workingHours.breakType === 'Included'
              ? 'Lunch break counts inside the working hours.'
              : 'Lunch break is deducted from the worked time.'}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
        <Field label="LOP weight for half day" error={p.errors.lopWeightHalfDay} helper="0.5 = half a lost-pay day per half-day mark.">
          <NumberInput
            value={String(draft.workingHours.lopWeightHalfDay ?? '')}
            parse={num}
            onCommit={(n) => set('workingHours.lopWeightHalfDay', n)}
            error={!!p.errors.lopWeightHalfDay}
          />
        </Field>
        {/* change 4: early-checkout field removed — lives in step 3's Early login and out */}
        <Field label="Single punch handling">
          <SelectInput
            value={draft.workingHours.singlePunchHandling}
            onChange={(v) => set('workingHours.singlePunchHandling', v)}
            options={opts(OPTION_SETS.singlePunchHandling)}
          />
        </Field>
        <Field label="Cross-midnight attribution">
          <SelectInput
            value={draft.workingHours.crossMidnightAttribution}
            onChange={(v) => set('workingHours.crossMidnightAttribution', v)}
            options={opts(OPTION_SETS.crossMidnightAttribution)}
          />
        </Field>
      </div>
      <div className="mt-4 space-y-3">
        <ToggleRow
          label="Insert lunch break when no break punch exists"
          description="Employees who never punch a break still get the configured lunch break applied."
          checked={draft.workingHours.insertBreakWithoutPunch}
          onChange={() => set('workingHours.insertBreakWithoutPunch', !draft.workingHours.insertBreakWithoutPunch)}
        />
        <ToggleRow
          label="Both punches required for the attendance mark"
          description="Both punch-in and punch-out are used for marking; a single punch follows the rule above."
          checked={draft.workingHours.bothPunchesRequired}
          onChange={() => set('workingHours.bothPunchesRequired', !draft.workingHours.bothPunchesRequired)}
        />
      </div>
    </Card>
  );
}

/* ─────────────── Step 5 — Overtime (change 5) ─────────────── */
export function StepOvertime(p: StepProps) {
  const { draft, set, errors } = p;
  const unit = draft.overtime.timeUnit;
  return (
    <Card
      title="Overtime"
      description="Manage overtime calculation rules, buffers and approvals for employees."
      badge="daily → weekly is rejected"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Field label="TimeLine">
          <Segmented
            value={unit}
            onChange={(v) => set('overtime.timeUnit', v)}
            options={[
              { value: 'hours', label: 'Hours' },
              { value: 'minutes', label: 'Minutes' },
            ]}
          />
        </Field>
        <UnitNumberField
          stepProps={p}
          path="overtime.otBufferMinutes"
          unit={unit}
          label={unit === 'hours' ? 'OT buffer after shift end (hours)' : 'OT buffer after shift end (minutes)'}
          required
        />
        <Field label="Overtime calculation method" required>
          <SelectInput
            value={draft.overtime.calculationMethod}
            onChange={(v) => set('overtime.calculationMethod', v)}
            options={opts(OPTION_SETS.otCalculationMethod)}
          />
        </Field>
        <Field label="OT applies to" helper="Staff receive C-Off instead of OT.">
          <SelectInput
            value={draft.overtime.appliesTo}
            onChange={(v) => set('overtime.appliesTo', v)}
            options={opts(OPTION_SETS.otAppliesTo)}
          />
        </Field>
        <UnitNumberField
          stepProps={p}
          path="overtime.dailyThresholdMinutes"
          unit={unit}
          label={unit === 'hours' ? 'Daily OT threshold (hours)' : 'Daily OT threshold (minutes)'}
          required
        />
        <UnitNumberField
          stepProps={p}
          path="overtime.weeklyThresholdMinutes"
          unit={unit}
          label={unit === 'hours' ? 'Weekly OT threshold (hours)' : 'Weekly OT threshold (minutes)'}
          required
        />
        <Field label="Overtime multiplier" error={errors.multiplier}>
          <NumberInput
            value={String(draft.overtime.multiplier ?? '')}
            parse={num}
            onCommit={(n) => set('overtime.multiplier', n)}
            error={!!errors.multiplier}
          />
        </Field>
        <Field label="Pre-approval required">
          <SelectInput
            value={draft.overtime.preApprovalRequired}
            onChange={(v) => set('overtime.preApprovalRequired', v)}
            options={opts(OPTION_SETS.preApprovalRequired)}
          />
        </Field>
        <Field label="Comp-off expiry">
          <SelectInput
            value={draft.overtime.compOffExpiry}
            onChange={(v) => set('overtime.compOffExpiry', v)}
            options={opts(OPTION_SETS.compOffExpiry)}
          />
        </Field>
        {/* change 5: "Split by grade" removed, "Discuss with Management" added (option set) */}
        <Field label="Comp-off conversion">
          <SelectInput
            value={draft.overtime.compOffConversion}
            onChange={(v) => set('overtime.compOffConversion', v)}
            options={opts(OPTION_SETS.compOffConversion)}
          />
        </Field>
      </div>
      <div className="mt-4 space-y-3">
        {/* change 5: second-meal deduction field + toggle removed */}
        <ToggleRow
          label="Ignore pre-shift work for overtime"
          description="A punch before shift time counts from shift time only."
          checked={draft.overtime.ignorePreShiftWork}
          onChange={() => set('overtime.ignorePreShiftWork', !draft.overtime.ignorePreShiftWork)}
        />
      </div>
    </Card>
  );
}

/* ─────────────── Step 6 — Weekend Rules (change 6) ─────────────── */
export function StepWeekendRules(p: StepProps) {
  const { draft, set, errors } = p;
  const toggleDay = (day: string) => {
    const cur = draft.weekend.offDays;
    set(
      'weekend.offDays',
      cur.includes(day) ? cur.filter((x: string) => x !== day) : [...cur, day]
    );
  };
  return (
    <Card
      title="Weekend Rules"
      description="Define the weekly off days of the shift calendar, what happens when an employee works on a week-off, and how week-off work is paid or converted. Weekly offs are freely selectable for rotational week-off companies."
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* change 6: week start is fully customisable */}
        <Field
          label="Week starts on"
          required
          error={errors.weekStartsOn}
          helper="Used for weekly OT accumulation and week-off counting — any day can start the week."
        >
          <SelectInput
            value={draft.weekend.weekStartsOn}
            onChange={(v) => set('weekend.weekStartsOn', v)}
            options={opts(OPTION_SETS.weekStartsOn)}
          />
        </Field>
      </div>
      <div className="mt-6">
        <h3 className="text-sm font-semibold text-slate-700 mb-1">Weekly off pattern</h3>
        <p className="text-xs text-slate-500 mb-3">
          Click any day to toggle it between Weekly off and Working — pick any combination for
          rotational week-offs. No selection means all days working.
        </p>
        {/* change 6: free day selection replaces the fixed pattern dropdown */}
        <DayToggleChips offDays={draft.weekend.offDays} onToggle={toggleDay} />
        <p className="text-xs text-slate-400 mt-2">
          {draft.weekend.offDays.length === 0
            ? 'All days working (no weekly off).'
            : `${draft.weekend.offDays.length} weekly off day${draft.weekend.offDays.length > 1 ? 's' : ''}: ${draft.weekend.offDays.join(', ')}.`}
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
        <Field label="If an employee works on a week-off" required>
          <SelectInput
            value={draft.weekend.worksOnWeekOffAction}
            onChange={(v) => set('weekend.worksOnWeekOffAction', v)}
            options={opts(OPTION_SETS.worksOnWeekOffAction)}
          />
        </Field>
        <Field label="Week-off OT multiplier" error={errors.weekOffOtMultiplier} helper="Applied when the week-off work is overtime.">
          <NumberInput
            value={String(draft.weekend.weekOffOtMultiplier ?? '')}
            parse={num}
            onCommit={(n) => set('weekend.weekOffOtMultiplier', n)}
            error={!!errors.weekOffOtMultiplier}
          />
        </Field>
        <Field
          label="Minimum minutes to count week-off work"
          required
          error={errors.minMinutesForWeekOffWork}
          helper="Below this week-off work is not counted for comp-off / OT."
        >
          <NumberInput
            value={String(draft.weekend.minMinutesForWeekOffWork ?? '')}
            parse={num}
            onCommit={(n) => set('weekend.minMinutesForWeekOffWork', n)}
            error={!!errors.minMinutesForWeekOffWork}
          />
        </Field>
        <Field label="Comp-off credit for full week-off day" helper="1 = one full compensatory off day.">
          <NumberInput
            value={String(draft.weekend.compOffCreditFullDay ?? '')}
            parse={num}
            onCommit={(n) => set('weekend.compOffCreditFullDay', n)}
          />
        </Field>
        <Field label="Comp-off validity">
          <SelectInput
            value={draft.weekend.compOffValidity}
            onChange={(v) => set('weekend.compOffValidity', v)}
            options={opts(OPTION_SETS.compOffValidity)}
          />
        </Field>
        <Field label="Week-off work approval">
          <SelectInput
            value={draft.weekend.weekOffWorkApproval}
            onChange={(v) => set('weekend.weekOffWorkApproval', v)}
            options={opts(OPTION_SETS.weekOffWorkApproval)}
          />
        </Field>
      </div>
      <div className="mt-4 space-y-3">
        <ToggleRow
          label="Count week-off work towards weekly overtime"
          description="Whether the week-off work is added to the weekly OT threshold calculation."
          checked={draft.weekend.countTowardWeeklyOt}
          onChange={() => set('weekend.countTowardWeeklyOt', !draft.weekend.countTowardWeeklyOt)}
        />
        <ToggleRow
          label="Show week-off work as an extra present day in muster"
          description="Week-off work appears as a separate present mark, not replacing the weekly off."
          checked={draft.weekend.showExtraPresentInMuster}
          onChange={() => set('weekend.showExtraPresentInMuster', !draft.weekend.showExtraPresentInMuster)}
        />
        <ToggleRow
          label="Treat a national holiday falling on a week-off as a working day claim"
          description="Off by default — a holiday on a week-off carries no compensatory benefit."
          checked={draft.weekend.holidayOnWeekOffClaim}
          onChange={() => set('weekend.holidayOnWeekOffClaim', !draft.weekend.holidayOnWeekOffClaim)}
        />
      </div>
    </Card>
  );
}

/* ─────────────── Step 7 — Auto-Present (change 7: unchanged fields) ─────────────── */
export function StepAutoPresent(p: StepProps) {
  const { draft, set, errors } = p;
  return (
    <Card
      title="Auto-Present — management employees"
      description="Management employees can be auto-present based on the defined rules below."
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Field
          label="Minutes credited per day"
          required
          error={errors.minutesCreditedPerDay}
          helper="Usually the shift duration, e.g. 480 for 09:00-17:30."
        >
          <NumberInput
            value={String(draft.autoPresent.minutesCreditedPerDay ?? '')}
            parse={num}
            onCommit={(n) => set('autoPresent.minutesCreditedPerDay', n)}
            error={!!errors.minutesCreditedPerDay}
          />
        </Field>
        <Field
          label="Back-fill window (days)"
          required
          error={errors.backfillWindowDays}
          helper="How far back a missed auto-present day is generated."
        >
          <NumberInput
            value={String(draft.autoPresent.backfillWindowDays ?? '')}
            parse={num}
            onCommit={(n) => set('autoPresent.backfillWindowDays', n)}
            error={!!errors.backfillWindowDays}
          />
        </Field>
        <Field label="Generation time" error={errors.generationTime} helper="Daily job that writes the auto-present attendance.">
          <TextInput
            type="time"
            value={draft.autoPresent.generationTime}
            onChange={(v) => set('autoPresent.generationTime', v)}
            error={!!errors.generationTime}
          />
        </Field>
        <Field label="Late marks for auto-present days">
          <SelectInput
            value={draft.autoPresent.lateMarks}
            onChange={(v) => set('autoPresent.lateMarks', v)}
            options={opts(OPTION_SETS.lateMarksAutoPresent)}
          />
        </Field>
        <Field label="Overtime for auto-present days">
          <SelectInput
            value={draft.autoPresent.overtime}
            onChange={(v) => set('autoPresent.overtime', v)}
            options={opts(OPTION_SETS.overtimeAutoPresent)}
          />
        </Field>
        <Field label="On approved leave / tour">
          <SelectInput
            value={draft.autoPresent.onLeaveTour}
            onChange={(v) => set('autoPresent.onLeaveTour', v)}
            options={opts(OPTION_SETS.onLeaveTour)}
          />
        </Field>
        <Field label="Regularisation window (days)">
          <SelectInput
            value={draft.autoPresent.regularisationWindowDays}
            onChange={(v) => set('autoPresent.regularisationWindowDays', v)}
            options={opts(OPTION_SETS.regularisationWindowDays)}
          />
        </Field>
        <Field label="Notify employee & reporting manager">
          <SelectInput
            value={draft.autoPresent.notify}
            onChange={(v) => set('autoPresent.notify', v)}
            options={opts(OPTION_SETS.notifyAutoPresent)}
          />
        </Field>
      </div>
      <div className="mt-4 space-y-3">
        <ToggleRow
          label="Auto-mark absent when the job fails to run"
          description="If the daily job does not run, the day stays pending instead of silently becoming absent."
          checked={draft.autoPresent.autoMarkAbsentOnJobFail}
          onChange={() => set('autoPresent.autoMarkAbsentOnJobFail', !draft.autoPresent.autoMarkAbsentOnJobFail)}
        />
        <ToggleRow
          label="Skip declared holidays and week-offs"
          description="Only real working days receive an auto-present entry."
          checked={draft.autoPresent.skipHolidaysWeekOffs}
          onChange={() => set('autoPresent.skipHolidaysWeekOffs', !draft.autoPresent.skipHolidaysWeekOffs)}
        />
      </div>
    </Card>
  );
}

/* ─────────────── Step 8 — Review & configure (change 8: follows all changes) ─────────────── */
export function StepReview({ draft }: StepProps) {
  const sections = summarizeForReview(draft);
  return (
    <div className="space-y-4">
      <Card
        title="Review & configure"
        description="Check every rule before saving. Saving creates a new immutable version — earlier versions are kept for audit and never overwritten, and the saved policy appears in the policy list."
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div>
            <p className="text-slate-500">Policy</p>
            <p className="font-medium text-slate-900">{draft.name || '—'}</p>
          </div>
          <div>
            <p className="text-slate-500">Code / Version</p>
            <p className="font-medium text-slate-900">
              {draft.policyCode || 'APR (auto)'} · {draft.version}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Effective</p>
            <p className="font-medium text-slate-900">
              {draft.effectiveFrom || '—'} → {draft.effectiveTo || 'open-ended'}
            </p>
          </div>
        </div>
      </Card>
      {sections.map((s) => (
        <div key={s.title} className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
          <h3 className="text-sm font-semibold text-slate-800 mb-3">{s.title}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2">
            {s.fields.map((f) => (
              <div key={f.label} className="flex items-baseline justify-between gap-4 border-b border-slate-100 py-1.5">
                <span className="text-sm text-slate-500">{f.label}</span>
                <span className="text-sm font-medium text-slate-800 text-right">{f.value}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
