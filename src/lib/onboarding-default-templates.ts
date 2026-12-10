/**
 * Default onboarding templates (BRD §10.3).
 * Seeded once per tenant the first time the Onboarding Templates screen is
 * opened (idempotent). Includes the four BASIC INDUCTION & TRAINING modules
 * the customer asked for: every new hire automatically gets these training
 * tasks so HR can verify the right employee completed them (score + evidence
 * recorded on the task).
 */
import type { PrismaClient } from '@/generated/prisma/client';

export interface DefaultTemplate {
  name: string;
  task: string;
  category: string;
  dueOffsetDays: number;
}

export const DEFAULT_ONBOARDING_TEMPLATES: DefaultTemplate[] = [
  // ── HR formalities ──
  { name: 'Employee profile verification', task: 'Verify employee profile & employment details', category: 'hr_docs', dueOffsetDays: 0 },
  { name: 'Employment agreement', task: 'Employment agreement — send & collect signature', category: 'hr_docs', dueOffsetDays: 0 },
  { name: 'Buddy assignment', task: 'Assign onboarding buddy & introduce', category: 'buddy_setup', dueOffsetDays: 0 },
  { name: 'Team introduction', task: 'Team introduction meeting', category: 'introduction', dueOffsetDays: 1 },

  // ── IT setup (BRD §8.6) ──
  { name: 'Corporate email creation', task: 'Create corporate email account', category: 'it_setup', dueOffsetDays: 0 },
  { name: 'Laptop allocation', task: 'Allocate laptop / device to employee', category: 'it_setup', dueOffsetDays: 0 },
  { name: 'VPN & software access', task: 'Provision VPN, software and system access', category: 'it_setup', dueOffsetDays: 1 },
  { name: 'ID card & access badge', task: 'Issue ID card and office access badge', category: 'it_setup', dueOffsetDays: 1 },

  // ── Payroll / project ──
  { name: 'Payroll setup', task: 'Payroll setup — salary structure, bank & statutory verification', category: 'payroll_setup', dueOffsetDays: 0 },
  { name: 'Project allocation', task: 'Assign initial work allocation and objectives', category: 'project_allocation', dueOffsetDays: 2 },

  // ── Basic induction & training (BRD §8.7 — basic set) ──
  { name: 'Company Introduction & Induction', task: 'Training: Company Introduction & Induction', category: 'training', dueOffsetDays: 1 },
  { name: 'HR Policies & Leave Overview', task: 'Training: HR Policies & Leave Overview', category: 'training', dueOffsetDays: 2 },
  { name: 'Information Security Basics', task: 'Training: Information Security Basics', category: 'training', dueOffsetDays: 3 },
  { name: 'Role-specific Tools Training', task: 'Training: Role-specific Tools & Applications', category: 'training', dueOffsetDays: 5 },

  // ── Policy acknowledgement (BRD §8.9) ──
  { name: 'Code of Conduct acknowledgement', task: 'Acknowledge Code of Conduct policy v1.0', category: 'compliance', dueOffsetDays: 1 },
  { name: 'Information Security policy acknowledgement', task: 'Acknowledge Information Security policy v1.0', category: 'compliance', dueOffsetDays: 1 },
];

/** Seeds the default templates once per tenant. Returns true when seeded. */
export async function ensureDefaultOnboardingTemplates(db: PrismaClient, tenantId: string | null | undefined): Promise<boolean> {
  try {
    const where = tenantId ? { tenantId } : {};
    const count = await db.onboardingTaskTemplate.count({ where: where as never });
    if (count > 0) return false;
    await db.onboardingTaskTemplate.createMany({
      data: DEFAULT_ONBOARDING_TEMPLATES.map((t) => ({
        tenantId: tenantId || undefined,
        name: t.name,
        task: t.task,
        category: t.category,
        dueOffsetDays: t.dueOffsetDays,
        isActive: true,
      })),
    });
    return true;
  } catch (e) {
    console.error('[onboarding-default-templates] seed failed (non-fatal):', e);
    return false;
  }
}
