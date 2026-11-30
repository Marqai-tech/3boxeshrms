import { db } from "@/lib/db";
import type {
  ApplicationRecord,
  BootstrapData,
  CandidateRecord,
  HistoryEntry,
  InterviewRecord,
  InterviewRound,
  PostingRecord,
  RequisitionRecord,
} from "./types";
import { offerActionLabel, type OfferHistoryEntry, type OfferRecord, type OfferStatus } from "./offers";
import {
  DEFAULT_BENEFITS,
  DEFAULT_DEPARTMENT,
  DEFAULT_LOCATION,
  type OfferTemplate,
} from "./offer-templates";

// ───────────────── serialization: Prisma rows → API records ─────────────────

type Row = Record<string, unknown>;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try {
    const v = JSON.parse(raw);
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function toRequisition(r: Row): RequisitionRecord {
  return {
    id: r.id as string,
    reqNumber: r.reqNumber as string,
    title: r.title as string,
    department: r.department as string,
    company: r.company as string,
    positionType: r.positionType as string,
    vacancies: r.vacancies as number,
    employmentType: r.employmentType as string,
    priority: r.priority as string,
    budget: (r.budget as string) ?? null,
    grade: (r.grade as string) ?? null,
    location: (r.location as string) ?? null,
    shiftTimings: (r.shiftTimings as string) ?? null,
    skills: parseJson<string[]>(r.skills, []),
    experience: (r.experience as string) ?? null,
    qualification: (r.qualification as string) ?? null,
    closingDate: (r.closingDate as string) ?? null,
    status: r.status as RequisitionRecord["status"],
    currentStep: r.currentStep as number,
    rounds: parseJson<InterviewRound[]>(r.rounds, []),
    history: parseJson<HistoryEntry[]>(r.history, []),
    createdAt: (r.createdAt as Date).toISOString(),
    updatedAt: (r.updatedAt as Date).toISOString(),
  };
}

export function toPosting(p: Row): PostingRecord {
  return {
    id: p.id as string,
    requisitionId: (p.requisitionId as string) ?? null,
    reqNumber: (p.reqNumber as string) ?? null,
    title: p.title as string,
    department: p.department as string,
    company: p.company as string,
    openings: p.openings as number,
    employmentType: p.employmentType as string,
    location: (p.location as string) ?? null,
    grade: (p.grade as string) ?? null,
    status: p.status as PostingRecord["status"],
    createdAt: (p.createdAt as Date).toISOString(),
  };
}

export function toCandidate(c: Row): CandidateRecord {
  return {
    id: c.id as string,
    name: c.name as string,
    email: c.email as string,
    phone: (c.phone as string) ?? null,
    title: (c.title as string) ?? null,
    experience: (c.experience as string) ?? null,
    skills: parseJson<string[]>(c.skills, []),
    source: c.source as string,
    status: (c.status as string) || "applied",
    inTalentPool: c.inTalentPool as boolean,
    resumeName: (c.resumeName as string) ?? null,
    createdAt: (c.createdAt as Date).toISOString(),
  };
}

export function toApplication(a: Row): ApplicationRecord {
  return {
    id: a.id as string,
    candidateId: a.candidateId as string,
    postingId: (a.postingId as string) ?? null,
    requisitionId: (a.requisitionId as string) ?? null,
    stage: a.stage as string,
    rating: (a.rating as number) ?? null,
    appliedAt: (a.appliedAt as Date).toISOString(),
  };
}

export function toInterview(i: Row): InterviewRecord {
  return {
    id: i.id as string,
    candidateId: i.candidateId as string,
    applicationId: (i.applicationId as string) ?? null,
    requisitionNumber: (i.requisitionNumber as string) ?? null,
    roundName: i.roundName as string,
    roundType: i.roundType as string,
    scheduledAt: (i.scheduledAt as Date).toISOString(),
    mode: i.mode as string,
    interviewers: parseJson<string[]>(i.interviewers, []),
    status: i.status as InterviewRecord["status"],
  };
}

export function toOffer(o: Row): OfferRecord {
  return {
    id: o.id as string,
    candidate: o.candidate as string,
    email: o.email as string,
    position: o.position as string,
    department: o.department as string,
    salary: o.salary as string,
    fixed: o.fixed as string,
    variable: o.variable as string,
    benefits: o.benefits as string,
    joiningDate: (o.joiningDate as Date).toISOString(),
    expiryDate: (o.expiryDate as Date).toISOString(),
    location: o.location as string,
    reqNumber: o.reqNumber as string,
    status: (o.status as OfferStatus) || "draft",
    notes: (o.notes as string) ?? "",
    history: parseJson<OfferHistoryEntry[]>(o.history, []),
    templateId: (o.templateId as string) ?? null,
    updatedAt: (o.updatedAt as Date).toISOString(),
  };
}

export function toOfferTemplate(t: Row): OfferTemplate {
  return {
    id: t.id as string,
    name: t.name as string,
    position: t.position as string,
    department: t.department as string,
    fixed: t.fixed as string,
    variable: t.variable as string,
    benefits: t.benefits as string,
    validDays: t.validDays as number,
    location: t.location as string,
    clauses: (t.clauses as string) ?? "",
    usageCount: t.usageCount as number,
    updatedAt: (t.updatedAt as Date).toISOString(),
  };
}

// ─────────────────────────────── seed (idempotent) ───────────────────────────────

function at(day: number, hour: number, min = 0): Date {
  // Nov/Dec 2026 anchor dates, stable seed timestamps
  return new Date(2026, 10, day, hour, min, 0);
}

function plusDays(days: number, hour: number, min = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, min, 0, 0);
  return d;
}

export async function ensureSeed(): Promise<void> {
  if ((await db.requisition.count()) === 0) await seedRecruitment();
  if ((await db.offerTemplate.count()) === 0) await seedOfferTemplates();
  if ((await db.offer.count()) === 0) await seedOffers();
}

async function seedRecruitment(): Promise<void> {
  const existing = await db.requisition.count();
  if (existing > 0) return;

  // Requisitions — mirrors the live build list
  const reqs = [
    {
      reqNumber: "REQ-2026-0114",
      title: "Finance Manager",
      department: "Finance — TechCorp Global",
      positionType: "new",
      vacancies: 2,
      employmentType: "full-time",
      priority: "high",
      budget: "8-12 LPA",
      grade: "Grade A — TechCorp Global",
      location: "Bangalore-Head Office — Bangalore",
      shiftTimings: "Morning Shift · 09:00–18:00",
      skills: JSON.stringify(["Tally", "GST Filing", "Excel Automation"]),
      experience: "3-5 years",
      qualification: "CA / MBA Finance",
      closingDate: "2026-12-31",
      status: "pending",
      currentStep: 0,
      rounds: JSON.stringify([
        { name: "Technical Round 1", type: "technical" },
        { name: "Case Study Discussion", type: "client" },
        { name: "HR Round", type: "hr" },
      ]),
      history: JSON.stringify([
        { action: "submitted", actor: "Rahul Verma (Hiring Manager)", at: at(26, 10, 14).toISOString() },
      ]),
      createdAt: at(26, 10, 14),
    },
    {
      reqNumber: "REQ-2026-0113",
      title: "Payroll Analyst",
      department: "Finance — TechCorp Global",
      positionType: "new",
      vacancies: 1,
      employmentType: "full-time",
      priority: "medium",
      budget: "8-12 LPA",
      grade: "Grade B — TechCorp Global",
      location: "Hyderabad-Head Office — Hyderabad",
      shiftTimings: "Morning Shift · 09:00–18:00",
      skills: JSON.stringify(["Tally", "GST Filing", "Excel Automation"]),
      experience: "3-5 years",
      qualification: "B.E. / B.Tech",
      closingDate: "2026-12-31",
      status: "approved",
      currentStep: 2,
      rounds: JSON.stringify([
        { name: "Technical Round 1", type: "technical" },
        { name: "AI Screening", type: "ai" },
        { name: "HR Round", type: "hr" },
      ]),
      history: JSON.stringify([
        { action: "submitted", actor: "Rahul Verma (Hiring Manager)", at: at(24, 9, 30).toISOString() },
        { action: "approved", actor: "HR Team", note: "Profile matches Q1 budget plan.", at: at(26, 14, 40).toISOString() },
        { action: "approved", actor: "Finance Team", note: "Budget 8-12 LPA approved.", at: at(26, 16, 5).toISOString() },
      ]),
      createdAt: at(24, 9, 30),
    },
    {
      reqNumber: "REQ-2026-0112",
      title: "Plant Supervisor",
      department: "Operations — ManufactPro Industries",
      positionType: "replacement",
      vacancies: 3,
      employmentType: "full-time",
      priority: "critical",
      budget: "6-9 LPA",
      grade: "Grade B — ManufactPro Industries",
      location: "Mumbai-Head Office — Mumbai",
      shiftTimings: "General Shift · 09:30–18:30",
      skills: JSON.stringify(["Safety Compliance", "Shift Management", "Lean Manufacturing"]),
      experience: "5-8 years",
      qualification: "Diploma / B.E.",
      closingDate: "2027-01-15",
      status: "pending",
      currentStep: 1,
      rounds: JSON.stringify([
        { name: "Technical Round 1", type: "technical" },
        { name: "HR Round", type: "hr" },
      ]),
      history: JSON.stringify([
        { action: "submitted", actor: "Suresh Patil (Plant Head)", at: at(25, 11, 0).toISOString() },
        { action: "approved", actor: "HR Team", at: at(26, 12, 20).toISOString() },
      ]),
      createdAt: at(25, 11, 0),
    },
    {
      reqNumber: "REQ-2026-0111",
      title: "Support Engineer",
      department: "IT — HealthFirst Solutions",
      positionType: "new",
      vacancies: 1,
      employmentType: "full-time",
      priority: "low",
      budget: "4-6 LPA",
      grade: "Grade C — HealthFirst Solutions",
      location: "London Office — London",
      shiftTimings: "Night Shift · 22:00–06:00",
      skills: JSON.stringify(["Ticketing", "Networking", "ITIL"]),
      experience: "1-3 years",
      qualification: "B.E. / B.Tech",
      closingDate: "2026-11-30",
      status: "rejected",
      currentStep: 1,
      rounds: JSON.stringify([
        { name: "Technical Round 1", type: "technical" },
        { name: "HR Round", type: "hr" },
      ]),
      history: JSON.stringify([
        { action: "submitted", actor: "Nina Patel (IT Manager)", at: at(22, 10, 0).toISOString() },
        {
          action: "rejected",
          actor: "Finance Team",
          note: "Night-shift budget not sanctioned for Q4 — re-raise in Q1.",
          at: at(23, 15, 45).toISOString(),
        },
      ]),
      createdAt: at(22, 10, 0),
    },
    {
      reqNumber: "REQ-2026-0110",
      title: "Recruiter",
      department: "HR — TechCorp Global",
      positionType: "new",
      vacancies: 1,
      employmentType: "full-time",
      priority: "medium",
      budget: "5-7 LPA",
      grade: "Grade C — TechCorp Global",
      location: "Bangalore-Head Office — Bangalore",
      shiftTimings: "General Shift · 09:30–18:30",
      skills: JSON.stringify(["Sourcing", "ATS", "Screening"]),
      experience: "2-4 years",
      qualification: "MBA HR",
      closingDate: "2026-12-15",
      status: "approved",
      currentStep: 2,
      rounds: JSON.stringify([
        { name: "HR Round", type: "hr" },
        { name: "AI Screening", type: "ai" },
      ]),
      history: JSON.stringify([
        { action: "submitted", actor: "Priya Sharma (HR Lead)", at: at(20, 9, 0).toISOString() },
        { action: "approved", actor: "HR Team", at: at(21, 10, 30).toISOString() },
        { action: "approved", actor: "Finance Team", at: at(21, 17, 10).toISOString() },
      ]),
      createdAt: at(20, 9, 0),
    },
    {
      reqNumber: "REQ-2026-0109",
      title: "Data Engineer 2",
      department: "IT — TechCorp Global",
      positionType: "new",
      vacancies: 1,
      employmentType: "full-time",
      priority: "high",
      budget: "12-18 LPA",
      grade: "Grade A — TechCorp Global",
      location: "Hyderabad-Head Office — Hyderabad",
      shiftTimings: "Morning Shift · 09:00–18:00",
      skills: JSON.stringify(["SQL", "Python", "Spark", "Airflow"]),
      experience: "4-6 years",
      qualification: "B.E. / B.Tech",
      closingDate: "2027-01-31",
      status: "draft",
      currentStep: 0,
      rounds: JSON.stringify([
        { name: "Technical Round 1", type: "technical" },
        { name: "Technical Round 2", type: "technical" },
        { name: "HR Round", type: "hr" },
      ]),
      history: JSON.stringify([
        { action: "created", actor: "Priya Sharma (HR Lead)", at: at(27, 9, 20).toISOString() },
      ]),
      createdAt: at(27, 9, 20),
    },
  ];
  await db.requisition.createMany({ data: reqs as never });

  // Job postings created from the two approved requisitions
  await db.jobPosting.createMany({
    data: [
      {
        reqNumber: "REQ-2026-0113",
        title: "Payroll Analyst",
        department: "Finance — TechCorp Global",
        openings: 1,
        employmentType: "full-time",
        location: "Hyderabad-Head Office — Hyderabad",
        grade: "Grade B — TechCorp Global",
        status: "open",
        createdAt: at(26, 16, 30),
      },
      {
        reqNumber: "REQ-2026-0110",
        title: "Recruiter",
        department: "HR — TechCorp Global",
        openings: 1,
        employmentType: "full-time",
        location: "Bangalore-Head Office — Bangalore",
        grade: "Grade C — TechCorp Global",
        status: "open",
        createdAt: at(21, 17, 30),
      },
    ] as never,
  });

  // Candidates — resumeName marks that the candidate uploaded a resume (profile shows View Resume)
  const candData = [
    { name: "Aarav Mehta", email: "aarav.mehta@example.com", phone: "+91 98450 11223", title: "Senior Accountant", experience: "4 years", skills: ["Tally", "GST Filing", "Excel Automation"], source: "applied", status: "screening", inTalentPool: false, resumeName: "Aarav_Mehta_Resume.pdf" },
    { name: "Diya Kapoor", email: "diya.kapoor@example.com", phone: "+91 99001 44556", title: "Payroll Specialist", experience: "5 years", skills: ["Payroll", "Tally", "Compliance"], source: "applied", status: "interview", inTalentPool: false, resumeName: "Diya_Kapoor_Resume.pdf" },
    { name: "Rohan Iyer", email: "rohan.iyer@example.com", phone: "+91 97654 78900", title: "Financial Analyst", experience: "3 years", skills: ["Budgeting", "Excel Automation"], source: "sourced", status: "applied", inTalentPool: false, resumeName: "Rohan_Iyer_Resume.pdf" },
    { name: "Sneha Reddy", email: "sneha.reddy@example.com", phone: "+91 90080 33445", title: "Talent Acquisition Executive", experience: "3 years", skills: ["Sourcing", "ATS", "Screening"], source: "applied", status: "interview", inTalentPool: false, resumeName: "Sneha_Reddy_Resume.pdf" },
    { name: "Karthik Rao", email: "karthik.rao@example.com", phone: "+91 91230 55667", title: "DevOps Engineer", experience: "6 years", skills: ["Kubernetes", "Python", "Airflow"], source: "sourced", status: "applied", inTalentPool: false, resumeName: null },
    { name: "Meera Nair", email: "meera.nair@example.com", phone: "+91 99870 22334", title: "HR Generalist", experience: "4 years", skills: ["Onboarding", "Employee Relations"], source: "referral", status: "shortlisted", inTalentPool: true, resumeName: "Meera_Nair_Resume.pdf" },
    { name: "Arjun Das", email: "arjun.das@example.com", phone: "+91 98200 99001", title: "Support Engineer", experience: "2 years", skills: ["Ticketing", "Networking"], source: "applied", status: "shortlisted", inTalentPool: true, resumeName: "Arjun_Das_Resume.pdf" },
    { name: "Ishita Bose", email: "ishita.bose@example.com", phone: "+91 97760 88112", title: "Payroll Analyst", experience: "4 years", skills: ["Tally", "Payroll", "Excel Automation"], source: "applied", status: "hired", inTalentPool: false, resumeName: "Ishita_Bose_Resume.pdf" },
  ];
  await db.candidate.createMany({ data: candData.map((c) => ({ ...c, skills: JSON.stringify(c.skills) })) as never });

  const cands = await db.candidate.findMany();
  const byEmail = (email: string) => cands.find((c) => c.email === email)!;
  const postings = await db.jobPosting.findMany();
  const payrollPosting = postings.find((p) => p.title === "Payroll Analyst")!;
  const recruiterPosting = postings.find((p) => p.title === "Recruiter")!;

  await db.application.createMany({
    data: [
      { candidateId: byEmail("aarav.mehta@example.com").id, postingId: payrollPosting.id, stage: "screening", rating: 4, appliedAt: at(26, 18, 0) },
      { candidateId: byEmail("diya.kapoor@example.com").id, postingId: payrollPosting.id, stage: "interview", rating: 5, appliedAt: at(26, 19, 15) },
      { candidateId: byEmail("ishita.bose@example.com").id, postingId: payrollPosting.id, stage: "offer", rating: 5, appliedAt: at(26, 20, 0) },
      { candidateId: byEmail("rohan.iyer@example.com").id, postingId: payrollPosting.id, stage: "applied", rating: 3, appliedAt: at(27, 10, 0) },
      { candidateId: byEmail("sneha.reddy@example.com").id, postingId: recruiterPosting.id, stage: "interview", rating: 4, appliedAt: at(25, 12, 0) },
      { candidateId: byEmail("meera.nair@example.com").id, postingId: recruiterPosting.id, stage: "screening", rating: 4, appliedAt: at(25, 14, 30) },
      { candidateId: byEmail("karthik.rao@example.com").id, postingId: null, stage: "applied", rating: 4, appliedAt: at(27, 11, 45) },
    ] as never,
  });

  const apps = await db.application.findMany();
  const appOf = (email: string) => apps.find((a) => a.candidateId === byEmail(email).id)!;

  await db.interview.createMany({
    data: [
      {
        candidateId: byEmail("diya.kapoor@example.com").id,
        applicationId: appOf("diya.kapoor@example.com").id,
        requisitionNumber: "REQ-2026-0113",
        roundName: "Technical Round 1",
        roundType: "technical",
        scheduledAt: plusDays(1, 10, 0),
        mode: "video",
        interviewers: JSON.stringify(["Vikram Shah", "Priya Sharma"]),
        status: "scheduled",
      },
      {
        candidateId: byEmail("diya.kapoor@example.com").id,
        applicationId: appOf("diya.kapoor@example.com").id,
        requisitionNumber: "REQ-2026-0113",
        roundName: "HR Round",
        roundType: "hr",
        scheduledAt: plusDays(3, 15, 30),
        mode: "onsite",
        interviewers: JSON.stringify(["Priya Sharma"]),
        status: "scheduled",
      },
      {
        candidateId: byEmail("sneha.reddy@example.com").id,
        applicationId: appOf("sneha.reddy@example.com").id,
        requisitionNumber: "REQ-2026-0110",
        roundName: "HR Round",
        roundType: "hr",
        scheduledAt: plusDays(1, 11, 30),
        mode: "video",
        interviewers: JSON.stringify(["Priya Sharma"]),
        status: "scheduled",
      },
      {
        candidateId: byEmail("ishita.bose@example.com").id,
        applicationId: appOf("ishita.bose@example.com").id,
        requisitionNumber: "REQ-2026-0113",
        roundName: "Client Round",
        roundType: "client",
        scheduledAt: plusDays(2, 16, 0),
        mode: "video",
        interviewers: JSON.stringify(["David Chen (Client)"]),
        status: "scheduled",
      },
      {
        candidateId: byEmail("rohan.iyer@example.com").id,
        applicationId: appOf("rohan.iyer@example.com").id,
        requisitionNumber: "REQ-2026-0113",
        roundName: "AI Screening",
        roundType: "ai",
        scheduledAt: plusDays(1, 9, 30),
        mode: "video",
        interviewers: JSON.stringify(["AI Interviewer"]),
        status: "scheduled",
      },
      {
        candidateId: byEmail("aarav.mehta@example.com").id,
        applicationId: appOf("aarav.mehta@example.com").id,
        requisitionNumber: "REQ-2026-0113",
        roundName: "AI Screening",
        roundType: "ai",
        scheduledAt: plusDays(-1, 14, 0),
        mode: "video",
        interviewers: JSON.stringify(["AI Interviewer"]),
        status: "completed",
      },
      {
        candidateId: byEmail("meera.nair@example.com").id,
        applicationId: appOf("meera.nair@example.com").id,
        requisitionNumber: "REQ-2026-0110",
        roundName: "AI Screening",
        roundType: "ai",
        scheduledAt: plusDays(-2, 11, 0),
        mode: "video",
        interviewers: JSON.stringify(["AI Interviewer"]),
        status: "completed",
      },
    ] as never,
  });
}

// Offers — mirrors the original demo pipeline (one per status)
async function seedOffers(): Promise<void> {
  const hist = (entries: [string, string, Date][]) =>
    JSON.stringify(entries.map(([action, actor, at]) => ({ action, actor, at: at.toISOString() })));
  const H = "Priya Sharma (HR Lead)";
  const F = "Finance Team (approved)";

  await db.offer.createMany({
    data: [
      {
        id: "OFF-2026-001",
        candidate: "Diya Kapoor",
        email: "diya.kapoor@example.com",
        position: "Payroll Analyst",
        department: "Finance — TechCorp Global",
        salary: "₹9.5 LPA",
        fixed: "₹8.2 LPA",
        variable: "₹1.3 LPA",
        benefits: DEFAULT_BENEFITS,
        joiningDate: plusDays(30, 9, 30),
        expiryDate: plusDays(9, 9, 30),
        location: DEFAULT_LOCATION,
        reqNumber: "REQ-2026-0113",
        status: "sent",
        notes: "Discussed relocation support on the final call.",
        history: hist([
          ["Offer created", H, at(26, 10, 0)],
          ["Sent for approval", H, at(27, 10, 0)],
          ["Offer sent to candidate", F, at(28, 10, 0)],
        ]),
        templateId: "TPL-001",
        createdAt: at(26, 10, 0),
      },
      {
        id: "OFF-2026-002",
        candidate: "Aarav Mehta",
        email: "aarav.mehta@example.com",
        position: "Senior Accountant",
        department: "Finance — TechCorp Global",
        salary: "₹12 LPA",
        fixed: "₹10.5 LPA",
        variable: "₹1.5 LPA",
        benefits: DEFAULT_BENEFITS + " · Annual fitness allowance",
        joiningDate: plusDays(21, 9, 30),
        expiryDate: plusDays(4, 9, 30),
        location: DEFAULT_LOCATION,
        reqNumber: "REQ-2026-0114",
        status: "accepted",
        notes: "Accepted on the first call — fast turnaround.",
        history: hist([
          ["Offer created", H, at(22, 10, 0)],
          ["Sent for approval", H, at(23, 10, 0)],
          ["Offer sent to candidate", F, at(24, 10, 0)],
          ["Offer accepted", "Aarav Mehta", at(27, 10, 0)],
        ]),
        templateId: "TPL-002",
        createdAt: at(22, 10, 0),
      },
      {
        id: "OFF-2026-003",
        candidate: "Rohan Iyer",
        email: "rohan.iyer@example.com",
        position: "Financial Analyst",
        department: "Finance — TechCorp Global",
        salary: "₹8 LPA",
        fixed: "₹7 LPA",
        variable: "₹1 LPA",
        benefits: DEFAULT_BENEFITS,
        joiningDate: plusDays(30, 9, 30),
        expiryDate: plusDays(14, 9, 30),
        location: DEFAULT_LOCATION,
        reqNumber: "REQ-2026-0113",
        status: "in_approval",
        notes: "Waiting on Finance sign-off for the Q1 band.",
        history: hist([
          ["Offer created", H, at(29, 9, 0)],
          ["Sent for approval", H, at(29, 15, 0)],
        ]),
        templateId: "TPL-001",
        createdAt: at(29, 9, 0),
      },
      {
        id: "OFF-2026-004",
        candidate: "Sneha Reddy",
        email: "sneha.reddy@example.com",
        position: "Recruiter",
        department: "HR — TechCorp Global",
        salary: "₹6.5 LPA",
        fixed: "₹6 LPA",
        variable: "₹0.5 LPA",
        benefits: DEFAULT_BENEFITS,
        joiningDate: plusDays(30, 9, 30),
        expiryDate: plusDays(14, 9, 30),
        location: DEFAULT_LOCATION,
        reqNumber: "REQ-2026-0110",
        status: "draft",
        notes: "Draft — confirm the referral bonus before sending.",
        history: hist([["Offer created", H, at(30, 9, 0)]]),
        templateId: "TPL-003",
        createdAt: at(30, 9, 0),
      },
      {
        id: "OFF-2026-005",
        candidate: "Karthik Rao",
        email: "karthik.rao@example.com",
        position: "Support Engineer",
        department: "IT — HealthFirst Solutions",
        salary: "₹5.2 LPA",
        fixed: "₹5.2 LPA",
        variable: "₹0 LPA",
        benefits: "Health insurance · Night-shift allowance · Cab facility",
        joiningDate: plusDays(45, 9, 30),
        expiryDate: plusDays(-6, 9, 30),
        location: "HealthFirst Hub — Bangalore",
        reqNumber: "REQ-2026-0111",
        status: "declined",
        notes: "Accepted a competing offer with night-shift allowance.",
        history: hist([
          ["Offer created", H, at(18, 10, 0)],
          ["Offer sent to candidate", F, at(20, 10, 0)],
          ["Offer declined", "Karthik Rao", at(24, 10, 0)],
        ]),
        templateId: "TPL-004",
        createdAt: at(18, 10, 0),
      },
      {
        id: "OFF-2026-006",
        candidate: "Meera Nair",
        email: "meera.nair@example.com",
        position: "HR Generalist",
        department: "HR — TechCorp Global",
        salary: "₹7 LPA",
        fixed: "₹6.3 LPA",
        variable: "₹0.7 LPA",
        benefits: DEFAULT_BENEFITS,
        joiningDate: at(30, 9, 30),
        expiryDate: at(25, 17, 0),
        location: DEFAULT_LOCATION,
        reqNumber: "REQ-2026-0110",
        status: "expired",
        notes: "No response before the expiry date.",
        history: hist([
          ["Offer created", H, at(5, 10, 0)],
          ["Offer sent to candidate", F, at(6, 10, 0)],
          ["Offer expired", "System", at(25, 17, 0)],
        ]),
        templateId: "TPL-003",
        createdAt: at(5, 10, 0),
      },
    ] as never,
  });
}

// Offer templates — reusable salary bands + clauses
async function seedOfferTemplates(): Promise<void> {
  await db.offerTemplate.createMany({
    data: [
      {
        id: "TPL-001",
        name: "Analyst — Standard Offer",
        position: "Payroll Analyst",
        department: DEFAULT_DEPARTMENT,
        fixed: "8.2",
        variable: "1.3",
        benefits: DEFAULT_BENEFITS,
        validDays: 14,
        location: DEFAULT_LOCATION,
        clauses: "Standard probation of 6 months. Relocation support available on request.",
        usageCount: 2,
        createdAt: at(21, 10, 0),
      },
      {
        id: "TPL-002",
        name: "Senior Accountant — Standard",
        position: "Senior Accountant",
        department: DEFAULT_DEPARTMENT,
        fixed: "10.5",
        variable: "1.5",
        benefits: DEFAULT_BENEFITS + " · Annual fitness allowance",
        validDays: 14,
        location: DEFAULT_LOCATION,
        clauses: "Standard probation of 6 months. Certification bonus paid on completion.",
        usageCount: 1,
        createdAt: at(16, 10, 0),
      },
      {
        id: "TPL-003",
        name: "HR Roles — Standard",
        position: "HR Generalist",
        department: "HR — TechCorp Global",
        fixed: "6.3",
        variable: "0.7",
        benefits: DEFAULT_BENEFITS,
        validDays: 14,
        location: DEFAULT_LOCATION,
        clauses: "Standard probation of 6 months. Referral bonus confirmed before send.",
        usageCount: 2,
        createdAt: at(10, 10, 0),
      },
      {
        id: "TPL-004",
        name: "Support Engineer — Rotational",
        position: "Support Engineer",
        department: "IT — HealthFirst Solutions",
        fixed: "5.2",
        variable: "0",
        benefits: "Health insurance · Night-shift allowance · Cab facility",
        validDays: 21,
        location: "HealthFirst Hub — Bangalore",
        clauses: "Rotational shifts (5 days). Night-shift allowance credited monthly.",
        usageCount: 1,
        createdAt: at(6, 10, 0),
      },
    ] as never,
  });
}

export async function loadAll(): Promise<BootstrapData> {
  const [requisitions, postings, candidates, applications, interviews, offers, templates] = await Promise.all([
    db.requisition.findMany({ orderBy: { createdAt: "desc" } }),
    db.jobPosting.findMany({ orderBy: { createdAt: "desc" } }),
    db.candidate.findMany({ orderBy: { createdAt: "asc" } }),
    db.application.findMany({ orderBy: { appliedAt: "desc" } }),
    db.interview.findMany({ orderBy: { scheduledAt: "asc" } }),
    db.offer.findMany({ orderBy: { updatedAt: "desc" } }),
    db.offerTemplate.findMany({ orderBy: { createdAt: "desc" } }),
  ]);
  return {
    requisitions: requisitions.map((r) => toRequisition(r as unknown as Row)),
    postings: postings.map((p) => toPosting(p as unknown as Row)),
    candidates: candidates.map((c) => toCandidate(c as unknown as Row)),
    applications: applications.map((a) => toApplication(a as unknown as Row)),
    interviews: interviews.map((i) => toInterview(i as unknown as Row)),
    offers: offers.map((o) => toOffer(o as unknown as Row)),
    templates: templates.map((t) => toOfferTemplate(t as unknown as Row)),
  };
}
