/**
 * Basic Induction & Training seed (BRD §8.7 — basic set).
 *
 * The customer asked for "some basic trainings so that we can check the right
 * employee is doing them or not". This seeds one training per core induction
 * category, idempotently, the first time the training APIs/dashboard run.
 * HR can then ASSIGN these trainings to specific employees; completion is
 * tracked per-employee via TrainingEnrollment + the linked OnboardingTask so
 * HR can verify WHO completed WHAT.
 */
import type PrismaClient from '@/generated/prisma/client';

export interface BasicTraining {
  title: string;
  category: string;
  description: string;
  trainer: string;
  offsetDays: number; // scheduled N days from now (upcoming session)
}

export const BASIC_TRAININGS: BasicTraining[] = [
  {
    title: 'Company Introduction & Induction',
    category: 'company_introduction',
    description: 'Welcome session — company history, mission, values, org structure and key people.',
    trainer: 'HR Team',
    offsetDays: 1,
  },
  {
    title: 'HR Policies & Attendance Overview',
    category: 'hr_policies',
    description: 'Working hours, attendance marking, leave types and the approval workflow.',
    trainer: 'HR Team',
    offsetDays: 2,
  },
  {
    title: 'Payroll & Attendance Basics',
    category: 'payroll_overview',
    description: 'Payroll cycle, salary structure overview, attendance influence on payroll.',
    trainer: 'Finance Team',
    offsetDays: 3,
  },
  {
    title: 'Code of Conduct',
    category: 'code_of_conduct',
    description: 'Expected professional behaviour, dress code, disciplinary process.',
    trainer: 'HR Team',
    offsetDays: 2,
  },
  {
    title: 'Information Security Basics',
    category: 'information_security',
    description: 'Password hygiene, phishing awareness, device and data handling rules.',
    trainer: 'IT Team',
    offsetDays: 3,
  },
  {
    title: 'Data Privacy Essentials',
    category: 'data_privacy',
    description: 'Handling personal and customer data, retention rules, incident reporting.',
    trainer: 'IT Team',
    offsetDays: 4,
  },
  {
    title: 'Workplace Guidelines & Safety',
    category: 'workplace_guidelines',
    description: 'Workplace etiquette, emergency procedures and safety practices.',
    trainer: 'Admin Team',
    offsetDays: 4,
  },
  {
    title: 'Role-specific Technical Training',
    category: 'role_technical',
    description: 'Tools, applications and domain training specific to the employee role.',
    trainer: 'Reporting Manager',
    offsetDays: 5,
  },
];

/** Seeds the basic trainings once per tenant database. Returns true when seeded. */
export async function ensureBasicTrainings(db: PrismaClient | Record<string, any>, tenantId?: string | null): Promise<boolean> {
  try {
    const titles = BASIC_TRAININGS.map((t) => t.title);
    const existing = await (db as any).training.count({ where: { title: { in: titles } } });
    if (existing >= BASIC_TRAININGS.length) return false;
    const rows = BASIC_TRAININGS.map((t) => ({
      title: t.title,
      description: t.description,
      category: t.category,
      trainer: t.trainer,
      mode: 'online',
      status: 'upcoming',
      startDate: new Date(Date.now() + t.offsetDays * 86400000),
      location: 'Online — Google Meet (link shared by HR)',
    }));
    await (db as any).training.createMany({ data: rows, skipDuplicates: true });
    return true;
  } catch (e) {
    console.error('[onboarding-basic-trainings] seed failed (non-fatal):', e);
    return false;
  }
}
