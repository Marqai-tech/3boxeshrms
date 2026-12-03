"use client";

// ─────────────────────────────────────────────────────────────────────────────
// RAISE NEW REQUISITION — restructured as an Ops Console style form with
// SUB-TABS (Role & Position / Requirements & Budget / Interview Rounds).
// Green & white console styling (emerald underline tabs + missing-field
// badges). Every field, option list and validation rule is unchanged.
// ─────────────────────────────────────────────────────────────────────────────

import * as React from "react";
import { toast } from "sonner";
import {
  Briefcase,
  IndianRupee,
  Users,
  Plus,
  Trash2,
  X,
  CalendarDays,
  Home,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Badge,
  BackBtn,
  Btn,
  Card,
  Crumb,
  FieldRow,
  INPUT_CLS,
  IconBtn,
  SkillChip,
} from "./ui";
import {
  APPROVAL_CHAIN,
  DEPARTMENTS,
  DESIGNATIONS,
  EMPLOYMENT_TYPES,
  GRADES,
  LOCATIONS,
  PRIORITIES,
  POSITION_TYPES,
  ROUND_TYPES,
  SHIFTS,
  type InterviewRound,
  type RequisitionRecord,
} from "@/lib/hrms/types";
import { cn } from "@/lib/utils";

interface Props {
  onBack: () => void;
  onCreated: (r: RequisitionRecord) => void;
}

interface FormState {
  department: string;
  designation: string;
  positionType: string;
  vacancies: string;
  employmentType: string;
  priority: string;
  budget: string;
  grade: string;
  location: string;
  shiftTimings: string;
  experience: string;
  qualification: string;
  closingDate: string;
}

const initialState: FormState = {
  department: DEPARTMENTS[0],
  designation: DESIGNATIONS[DEPARTMENTS[0]][0],
  positionType: "new",
  vacancies: "1",
  employmentType: "full-time",
  priority: "medium",
  budget: "",
  grade: "",
  location: "",
  shiftTimings: "",
  experience: "",
  qualification: "",
  closingDate: "",
};

// ── Ops Console sub-tabs: which validation keys live on which tab ──
type FormTab = "role" | "requirements" | "rounds";

const FORM_TABS: { key: FormTab; label: string; icon: React.ElementType; fields: string[] }[] = [
  {
    key: "role",
    label: "Role & Position",
    icon: Briefcase,
    fields: ["department", "designation", "positionType", "vacancies", "employmentType", "priority"],
  },
  {
    key: "requirements",
    label: "Requirements & Budget",
    icon: IndianRupee,
    fields: ["budget", "skills", "experience", "qualification", "closingDate"],
  },
  {
    key: "rounds",
    label: "Interview Rounds",
    icon: Users,
    fields: ["rounds"],
  },
];

function SelectField({
  value,
  onChange,
  options,
  placeholder,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  placeholder: string;
  id: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className={INPUT_CLS + " justify-between"}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="max-h-64 text-[11px]">
        {options.map((o) => (
          <SelectItem key={o} value={o} className="text-[11px]">
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RequisitionForm({ onBack, onCreated }: Props) {
  const [formTab, setFormTab] = React.useState<FormTab>("role");
  const [f, setF] = React.useState<FormState>(initialState);
  const [skills, setSkills] = React.useState<string[]>([]);
  const [skillInput, setSkillInput] = React.useState("");
  const [rounds, setRounds] = React.useState<InterviewRound[]>([
    { name: "Technical Round 1", type: "technical" },
  ]);
  const [busy, setBusy] = React.useState<"draft" | "submit" | null>(null);
  const [missing, setMissing] = React.useState<Set<string>>(new Set());

  const set = (k: keyof FormState) => (v: string) => {
    setF((prev) => {
      const next = { ...prev, [k]: v };
      if (k === "department") {
        next.designation = DESIGNATIONS[v]?.[0] ?? "";
      }
      return next;
    });
    setMissing((m) => {
      const n = new Set(m);
      n.delete(k);
      return n;
    });
  };

  const addSkill = () => {
    const v = skillInput.trim().replace(/,+$/, "");
    if (!v) return;
    if (skills.some((s) => s.toLowerCase() === v.toLowerCase())) {
      toast.info(`"${v}" is already added.`);
      setSkillInput("");
      return;
    }
    setSkills((s) => [...s, v]);
    setSkillInput("");
    setMissing((m) => {
      const n = new Set(m);
      n.delete("skills");
      return n;
    });
  };

  const onSkillKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addSkill();
    }
  };

  const addRound = () => {
    setRounds((r) => [...r, { name: "", type: "technical" }]);
  };

  const missingOn = (tab: FormTab) =>
    FORM_TABS.find((t) => t.key === tab)?.fields.filter((k) => missing.has(k)).length ?? 0;

  const validate = (forSubmit: boolean): string | null => {
    const need: [boolean, string, string][] = [
      [!f.department, "department", "Department is required."],
      [!f.designation, "designation", "Position / designation is required."],
      [!f.positionType, "positionType", "Position type is required."],
      [!(Number(f.vacancies) >= 1), "vacancies", "Vacancies must be at least 1."],
      [!f.employmentType, "employmentType", "Employment type is required."],
      [!f.priority, "priority", "Priority is required."],
      [!f.budget.trim(), "budget", "Budget is required."],
      [skills.length === 0, "skills", "Add at least one required skill."],
      [!f.experience.trim(), "experience", "Experience required is required."],
      [!f.qualification.trim(), "qualification", "Qualification is required."],
      [forSubmit && !f.closingDate, "closingDate", "Position closing date is required."],
      [
        rounds.length === 0 || rounds.some((r) => !r.name.trim()),
        "rounds",
        "Every interview round needs a name (at least one round is required).",
      ],
    ];
    const first = need.find(([bad]) => bad);
    if (first) {
      const badKeys = new Set(need.filter(([bad]) => bad).map(([, key]) => key));
      setMissing(badKeys);
      // jump straight to the sub-tab that owns the first missing field
      const owner = FORM_TABS.find((t) => t.fields.some((k) => badKeys.has(k)));
      if (owner) setFormTab(owner.key);
      return first[2];
    }
    setMissing(new Set());
    return null;
  };

  const save = async (submit: boolean) => {
    const err = validate(submit);
    if (err) {
      toast.error(err);
      return;
    }
    setBusy(submit ? "submit" : "draft");
    try {
      const res = await fetch("/api/requisitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: f.designation,
          department: f.department,
          positionType: f.positionType,
          vacancies: Number(f.vacancies),
          employmentType: f.employmentType,
          priority: f.priority,
          budget: f.budget,
          grade: f.grade || undefined,
          location: f.location || undefined,
          shiftTimings: f.shiftTimings || undefined,
          skills,
          experience: f.experience,
          qualification: f.qualification,
          closingDate: f.closingDate || undefined,
          rounds: rounds.map((r) => ({ name: r.name.trim(), type: r.type })),
          submit,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save requisition.");
      toast.success(
        submit
          ? `Requisition ${data.reqNumber} submitted for approval.`
          : `Requisition ${data.reqNumber} saved as draft.`,
      );
      onCreated(data as RequisitionRecord);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save requisition.");
    } finally {
      setBusy(null);
    }
  };

  const err = (k: string) => (missing.has(k) ? "border-red-400 focus-visible:border-red-400" : undefined);

  return (
    <div className="flex flex-col gap-3">
      <Crumb
        items={[
          <Home key="home" className="h-3 w-3 text-slate-400" aria-hidden />,
          <span key="mod">Recruitment</span>,
          <span key="list">Requisition List</span>,
          <span key="cur" className="font-bold text-green-700">Raise Requisition</span>,
        ]}
      />

      {/* header + back */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <BackBtn onClick={onBack} label="Back to Requisition List" />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-[16px] font-extrabold tracking-[-0.01em] text-slate-900">Raise New Requisition</h1>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Create a hiring request with role details, requirements, budget and interview rounds.
          </p>
        </div>
        <Badge className="bg-green-100 text-green-700">Draft</Badge>
      </div>

      {/* approval path (read-only) */}
      <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
        <span className="text-[11px] text-slate-500">
          Required fields are marked with <b className="text-red-500">*</b>
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <b className="text-slate-600">Approval Path:</b>
          {APPROVAL_CHAIN.map((s) => (
            <React.Fragment key={s.key}>
              <span className="rounded-md border border-green-100 bg-green-50 px-2 py-0.5 text-[11px] font-bold text-green-700">
                {s.label}
              </span>
              <span className="text-slate-400" aria-hidden>→</span>
            </React.Fragment>
          ))}
          <span className="rounded-md border border-green-100 bg-green-50 px-2 py-0.5 text-[11px] font-bold text-green-700">
            Job Posting
          </span>
        </span>
      </Card>

      {/* ── Ops Console sub-tabbed form card ── */}
      <Card className="overflow-hidden">
        <div
          role="tablist"
          aria-label="Requisition form sections"
          className="flex overflow-x-auto border-b border-emerald-100 bg-emerald-50/40 px-3 pt-1"
        >
          {FORM_TABS.map((t) => {
            const n = missingOn(t.key);
            return (
              <button
                key={t.key}
                role="tab"
                type="button"
                aria-selected={formTab === t.key}
                onClick={() => setFormTab(t.key)}
                className={cn(
                  "-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[11.5px] font-extrabold transition",
                  formTab === t.key
                    ? "border-emerald-600 text-emerald-700"
                    : "border-transparent text-slate-400 hover:text-slate-600",
                )}
              >
                <t.icon className="h-3.5 w-3.5" aria-hidden />
                {t.label}
                {n > 0 ? (
                  <span className="ml-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-extrabold leading-none text-white">
                    {n}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="p-4">
          {/* ── TAB 1: Role & Position ── */}
          {formTab === "role" ? (
            <div className="grid grid-cols-[118px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-3 max-[560px]:grid-cols-1">
              <FieldRow label="Department" required>
                <SelectField id="dept" value={f.department} onChange={set("department")} options={DEPARTMENTS} placeholder="Select department" />
              </FieldRow>
              <FieldRow label="Position / Designation" required>
                <SelectField id="desig" value={f.designation} onChange={set("designation")} options={DESIGNATIONS[f.department] ?? []} placeholder="Select designation" />
              </FieldRow>
              <FieldRow label="Position Type" required>
                <SelectField id="ptype" value={f.positionType} onChange={set("positionType")} options={POSITION_TYPES} placeholder="Select type" />
              </FieldRow>
              <FieldRow label="Vacancies" required>
                <Input
                  id="vac"
                  type="number"
                  min={1}
                  className={INPUT_CLS + " " + (err("vacancies") ?? "")}
                  value={f.vacancies}
                  onChange={(e) => set("vacancies")(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Employment Type" required>
                <SelectField id="etype" value={f.employmentType} onChange={set("employmentType")} options={EMPLOYMENT_TYPES} placeholder="Select type" />
              </FieldRow>
              <FieldRow label="Priority" required>
                <SelectField id="prio" value={f.priority} onChange={set("priority")} options={PRIORITIES} placeholder="Select priority" />
              </FieldRow>
            </div>
          ) : null}

          {/* ── TAB 2: Requirements & Budget ── */}
          {formTab === "requirements" ? (
            <div className="grid grid-cols-[118px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-3 max-[560px]:grid-cols-1">
              <FieldRow label="Budget" required hint="Single budget figure (replaces the old min–max pair).">
                <Input
                  id="budget"
                  placeholder="e.g. 8-12 LPA"
                  className={INPUT_CLS + " " + (err("budget") ?? "")}
                  value={f.budget}
                  onChange={(e) => set("budget")(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Grade" hint="From Company → Salary Structures.">
                <SelectField id="grade" value={f.grade} onChange={set("grade")} options={GRADES} placeholder="Select grade" />
              </FieldRow>
              <FieldRow label="Location" hint="From Company → Branches.">
                <SelectField id="loc" value={f.location} onChange={set("location")} options={LOCATIONS} placeholder="Select location" />
              </FieldRow>
              <FieldRow label="Shift Timings" hint="From Company → Shifts.">
                <SelectField id="shift" value={f.shiftTimings} onChange={set("shiftTimings")} options={SHIFTS} placeholder="Select shift" />
              </FieldRow>
              <FieldRow label="Required Skills" required>
                <div
                  className={
                    "flex min-h-[34px] w-full flex-wrap items-center gap-1 rounded-md border bg-white px-1.5 py-1 " +
                    (err("skills") ? "border-red-400" : "border-slate-300")
                  }
                >
                  {skills.map((s) => (
                    <SkillChip key={s} onRemove={() => setSkills((prev) => prev.filter((x) => x !== s))}>
                      {s}
                    </SkillChip>
                  ))}
                  <input
                    aria-label="Add skill"
                    className="h-5 min-w-[90px] flex-1 border-0 bg-transparent text-[11px] text-slate-800 outline-none placeholder:text-slate-400"
                    placeholder="Add skill…"
                    value={skillInput}
                    onChange={(e) => setSkillInput(e.target.value)}
                    onKeyDown={onSkillKey}
                    onBlur={addSkill}
                  />
                </div>
              </FieldRow>
              <FieldRow label="Experience Required" required>
                <Input
                  id="exp"
                  placeholder="e.g. 3-5 years"
                  className={INPUT_CLS + " " + (err("experience") ?? "")}
                  value={f.experience}
                  onChange={(e) => set("experience")(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Qualification" required>
                <Input
                  id="qual"
                  placeholder="e.g. B.E. / B.Tech"
                  className={INPUT_CLS + " " + (err("qualification") ?? "")}
                  value={f.qualification}
                  onChange={(e) => set("qualification")(e.target.value)}
                />
              </FieldRow>
              <FieldRow label="Position Closing Date" required>
                <Input
                  id="close"
                  type="date"
                  className={INPUT_CLS + " " + (err("closingDate") ?? "")}
                  value={f.closingDate}
                  onChange={(e) => set("closingDate")(e.target.value)}
                />
              </FieldRow>
            </div>
          ) : null}

          {/* ── TAB 3: Interview Rounds ── */}
          {formTab === "rounds" ? (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500">
                  At least one round is required — every round needs a name.
                </p>
                <Btn variant="outlineGreen" onClick={addRound}>
                  <Plus className="h-3.5 w-3.5" aria-hidden /> Add Round
                </Btn>
              </div>
              <div className={"overflow-hidden rounded-lg border " + (err("rounds") ? "border-red-400" : "border-slate-200")}>
                <div className="grid grid-cols-[36px_minmax(0,1fr)_140px_44px] items-center gap-2 bg-green-50 px-3 py-2 text-[11px] font-extrabold text-slate-700 max-[560px]:grid-cols-[28px_minmax(0,1fr)_44px]">
                  <span>#</span>
                  <span>Round Name</span>
                  <span className="max-[560px]:hidden">Round Type</span>
                  <span className="text-center">Actions</span>
                </div>
                {rounds.map((r, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-[36px_minmax(0,1fr)_140px_44px] items-center gap-2 border-t border-slate-100 px-3 py-1.5 max-[560px]:grid-cols-[28px_minmax(0,1fr)_44px]"
                  >
                    <span className="text-[12px] font-bold text-slate-500">{i + 1}</span>
                    <Input
                      aria-label={`Round ${i + 1} name`}
                      className={INPUT_CLS + " bg-slate-50 focus-visible:bg-white"}
                      value={r.name}
                      placeholder={`Round ${i + 1} name`}
                      onChange={(e) =>
                        setRounds((prev) => prev.map((x, xi) => (xi === i ? { ...x, name: e.target.value } : x)))
                      }
                    />
                    <div className="max-[560px]:hidden">
                      <Select
                        value={r.type}
                        onValueChange={(v) => setRounds((prev) => prev.map((x, xi) => (xi === i ? { ...x, type: v } : x)))}
                      >
                        <SelectTrigger className={INPUT_CLS + " justify-between"}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="text-[11px]">
                          {ROUND_TYPES.map((t) => (
                            <SelectItem key={t} value={t} className="text-[11px] capitalize">
                              {t}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex justify-center">
                      <IconBtn
                        aria-label={`Remove round ${i + 1}`}
                        className="text-red-500 hover:bg-red-50 hover:text-red-600"
                        onClick={() => setRounds((prev) => prev.filter((_, xi) => xi !== i))}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </IconBtn>
                    </div>
                  </div>
                ))}
                {rounds.length === 0 ? (
                  <p className="border-t border-slate-100 px-3 py-3 text-[11px] text-slate-400">
                    No rounds yet — add at least one interview round.
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {/* actions bar — wraps, never overlaps */}
      <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <Btn variant="ghost" onClick={onBack}>
          <X className="h-3.5 w-3.5" aria-hidden /> Cancel
        </Btn>
        <Btn variant="outlineGreen" disabled={busy !== null} onClick={() => save(false)}>
          <CalendarDays className="h-3.5 w-3.5" aria-hidden />
          {busy === "draft" ? "Saving…" : "Save as Draft"}
        </Btn>
        <Btn variant="primary" disabled={busy !== null} onClick={() => save(true)}>
          {busy === "submit" ? "Submitting…" : "Submit for Approval"}
        </Btn>
      </div>
    </div>
  );
}
