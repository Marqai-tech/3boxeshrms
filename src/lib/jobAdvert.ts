/**
 * Job advert template engine (2026-12, user requirement):
 *
 * The "Write the advert" free-form editor is replaced by a ROLE-BASED
 * TEMPLATE that auto-creates the advert when a requisition is selected,
 * following the company JD document structure exactly:
 *
 *   About the company / Role Review / What you will do /
 *   Basic qualifications / Preferred Qualifications / Our commitment to you
 *
 * Everything stays editable — HR can adjust every section (especially the
 * skills-driven ones) before saving. Screening questions are removed.
 *
 * Shared by JobsToPostFlow (client), the AI draft route and the upload
 * parse route — keep this file dependency-free (pure TS).
 */

export interface AdvertSections {
  about: string;       // About the company
  review: string;      // Role Review
  doing: string;       // What you will do (bullets, one per line)
  looking: string;     // Basic qualifications (bullets)
  preferred: string;   // Preferred Qualifications (bullets)
  commitment: string;  // Our commitment to you
}

export interface TemplateRoleInput {
  title?: string | null;
  department?: string | null;
  location?: string | null;
  experience?: string | null;
  qualification?: string | null;
  skills?: string[] | null;
}

/** Template families — auto-picked from the role, switchable in the UI. */
export const TEMPLATE_FAMILIES: Array<{ key: string; label: string; match: RegExp }> = [
  { key: 'cloud', label: 'Cloud Infrastructure & Operations', match: /cloud|infra|operations|devops|sre|platform|network|system admin/i },
  { key: 'engineering', label: 'Engineering & Development', match: /engineer|develop|software|technical|qa|quality|data|architect/i },
  { key: 'business', label: 'Business & Corporate Functions', match: /sales|market|finance|account|hr|people|talent|admin|legal|procure|support/i },
  { key: 'general', label: 'General Professional', match: /$^/ }, // never matches — explicit fallback
];

export function pickTemplateFamily(role: TemplateRoleInput): string {
  const hay = `${role.title || ''} ${role.department || ''}`;
  for (const f of TEMPLATE_FAMILIES) {
    if (f.key !== 'general' && f.match.test(hay)) return f.key;
  }
  return 'general';
}

const BULLETS: Record<string, { doing: string[]; preferred: string[] }> = {
  cloud: {
    doing: [
      'Lead the strategy, operations, governance and continuous improvement of cloud infrastructure and support functions',
      'Own cloud platform reliability, availability, performance, scalability, resiliency and disaster-recovery readiness',
      'Drive modernisation, automation, Infrastructure-as-Code, CI/CD enablement and cloud standardisation initiatives',
      'Establish and track operational KPIs such as service availability, incident response SLAs, MTTR and change success rate',
      'Partner with Engineering, Product, Security, Finance, vendors and business teams to convert business needs into delivery',
      'Lead incident management, root-cause analysis, problem management, audit remediation and risk mitigation',
      'Recruit, mentor, develop and lead high-performing cloud and infrastructure teams',
    ],
    preferred: [
      'Experience leading enterprise cloud transformation, infrastructure modernisation or platform reliability programmes',
      'Relevant professional certifications (solutions architect, administration or security)',
      'Strong facilitation, conflict-resolution and executive-level communication skills',
    ],
  },
  engineering: {
    doing: [
      'Design, build and operate scalable services behind our platform with a focus on quality and delivery',
      'Own reliability, performance and maintainability of your area end to end',
      'Drive engineering best practices: code review, automation, testing and continuous integration',
      'Establish and track delivery and quality metrics such as cycle time, defect escape rate and coverage',
      'Partner with Product, Design and business teams to convert requirements into incremental delivery',
      'Mentor engineers, review designs and raise the technical bar across the team',
    ],
    preferred: [
      'Experience modernising legacy systems or leading platform/engineering enablement initiatives',
      'Contributions to internal tooling, developer experience or open-source communities',
      'Strong written communication and the ability to influence without authority',
    ],
  },
  business: {
    doing: [
      'Own the strategy and day-to-day operations of your function with clear goals and governance',
      'Build and track the operating metrics that matter for the function and report them to leadership',
      'Streamline processes, tooling and compliance so the team scales without friction',
      'Partner with internal teams and external vendors to deliver business outcomes',
      'Lead, coach and grow a high-performing team with clear ownership and development plans',
    ],
    preferred: [
      'Experience in transformation, process excellence or cross-functional programme leadership',
      'Professional certifications relevant to the function',
      'Strong stakeholder management and executive communication skills',
    ],
  },
  general: {
    doing: [
      'Own your area end to end — strategy, execution and continuous improvement',
      'Collaborate across teams to deliver outcomes and unblock delivery',
      'Establish and track the key metrics for your area and report progress to leadership',
      'Mentor teammates and contribute to a culture of ownership and learning',
    ],
    preferred: [
      'Experience working in cross-functional or programme-level initiatives',
      'Relevant professional certifications for the domain',
      'Strong communication and stakeholder-management skills',
    ],
  },
};

/**
 * Auto-create the advert sections for a role from the approved requisition.
 * Headings mirror the company JD document exactly (user requirement:
 * "same heading that are there in the document").
 */
export function buildRoleTemplate(role: TemplateRoleInput, familyKey?: string, companyName?: string): AdvertSections {
  const family = familyKey && BULLETS[familyKey] ? familyKey : pickTemplateFamily(role);
  const bullets = BULLETS[family];
  const title = role.title || 'this role';
  const dept = role.department || 'the team';
  const loc = role.location || 'the listed location';
  const skills = (role.skills || []).filter(Boolean);
  const exp = role.experience || 'Relevant industry experience';
  const qual = role.qualification || "Bachelor's degree in a relevant discipline";
  const company = companyName || 'Our company';
  const k1 = skills[0] || 'core domain areas';
  const k2 = skills[1] || 'process excellence';
  const k3 = skills[2] || 'stakeholder management';

  return {
    about: `${company} is a global technology company and a leading provider of enterprise software solutions, serving many of the world's most respected organisations. Our platform combines deep domain expertise, an extensible architecture, broad integrations and modern digital capabilities to help customers run and grow their core business.`,
    review: `As a ${title}, you will be responsible for leading ${dept} at ${loc}. The key focus of this role is to provide strategic and operational leadership across ${k1}, ${k2} and ${k3}. You'll manage teams, strengthen operational governance, communicate progress and risks to leadership, and continuously improve how we deliver for our customers.`,
    doing: bullets.doing.join('\n'),
    looking: [
      `${exp} in the field`,
      `Strong hands-on experience with ${k1}`,
      `${qual} or equivalent practical experience`,
      'Proven ability to work with cross-functional teams and manage competing priorities',
    ].join('\n'),
    preferred: bullets.preferred.join('\n'),
    commitment: `At ${company}, we are committed to creating an environment where talented professionals can do meaningful work, grow their careers and make an impact. We value ownership, collaboration, continuous learning and innovation, and we encourage every team member to bring their best self to work every day.`,
  };
}

/** Headings used in the stored description — order matters. */
const SECTION_DEFS: Array<{ key: keyof AdvertSections; heads: string[] }> = [
  { key: 'about', heads: ['About the company', 'About the role'] }, // second = legacy drafts
  { key: 'review', heads: ['Role Review'] },
  { key: 'doing', heads: ['What you will do', "What you'll do"] },
  { key: 'looking', heads: ['Basic qualifications', "What we're looking for"] },
  { key: 'preferred', heads: ['Preferred Qualifications'] },
  { key: 'commitment', heads: ['Our commitment to you'] },
];

/** Split a raw advert text (uploaded document or stored description) into sections. */
export function splitAdvertSections(text: string): AdvertSections {
  const out: AdvertSections = { about: '', review: '', doing: '', looking: '', preferred: '', commitment: '' };
  if (!text) return out;
  const marks: Array<{ pos: number; key: keyof AdvertSections; head: string }> = [];
  for (const def of SECTION_DEFS) {
    for (const head of def.heads) {
      let pos = text.indexOf(head);
      while (pos >= 0) {
        const before = text.slice(Math.max(0, pos - 1), pos);
        if (pos === 0 || /\n[ \t]*$/.test(before)) break; // heading starts its own line
        pos = text.indexOf(head, pos + 1);
      }
      if (pos >= 0) marks.push({ pos, key: def.key, head });
    }
  }
  marks.sort((a, b) => a.pos - b.pos);
  const seen = new Set<string>();
  const ordered = marks.filter((m) => (seen.has(m.key) ? false : (seen.add(m.key), true)));
  for (let i = 0; i < ordered.length; i++) {
    const start = ordered[i].pos + ordered[i].head.length;
    const end = i + 1 < ordered.length ? ordered[i + 1].pos : text.length;
    const raw = text.slice(start, end).replace(/^[ \t]*:?[ \t]*\r?\n?/, '').trim();
    out[ordered[i].key] = raw;
  }
  return out;
}

/** Parse the stored plain-text advert (description) back into its sections. */
export function parseAdvert(description: string): AdvertSections {
  return splitAdvertSections(description || '');
}

/** Compose the plain-text advert the portal job board renders. */
export function composeAdvert(d: AdvertSections): string {
  const list = (v: string) => v.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => (l.startsWith('-') ? l : `- ${l}`)).join('\n');
  const para = (v: string) => v.trim();
  const parts: string[] = [];
  if (para(d.about)) parts.push(`About the company\n${para(d.about)}`);
  if (para(d.review)) parts.push(`Role Review\n${para(d.review)}`);
  if (d.doing.trim()) parts.push(`What you will do\n${list(d.doing)}`);
  if (d.looking.trim()) parts.push(`Basic qualifications\n${list(d.looking)}`);
  if (d.preferred.trim()) parts.push(`Preferred Qualifications\n${list(d.preferred)}`);
  if (para(d.commitment)) parts.push(`Our commitment to you\n${para(d.commitment)}`);
  return parts.join('\n\n') || 'About the company\n—';
}
