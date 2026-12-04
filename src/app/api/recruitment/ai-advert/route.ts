import { NextRequest, NextResponse } from 'next/server';
import ZAI from 'z-ai-web-dev-sdk';
import { getDb, getPlatformDb } from '@/lib/tenant-db';
import { verifyToken, getTokenFromHeaders } from '@/lib/auth';
import { buildRoleTemplate, composeAdvert, parseAdvert, type AdvertSections } from '@/lib/jobAdvert';

/**
 * POST /api/recruitment/ai-advert — "Draft with AI" for the Post Jobs flow.
 *
 * Builds a JD from the approved requisition following the company document
 * headings (About the company / Role Review / What you will do / Basic
 * qualifications / Preferred Qualifications / Our commitment to you) and asks
 * the LLM to tailor each section to the role. Falls back to the deterministic
 * role template (source: 'template') whenever the AI call fails, so the UI
 * never blocks.
 */
export async function POST(request: NextRequest) {
  const token = getTokenFromHeaders(request);
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const decoded = await verifyToken(token);
  if (!decoded) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => ({} as Record<string, unknown>));
  const requisitionId = typeof body.requisitionId === 'string' ? body.requisitionId : '';
  const templateKey = typeof body.templateKey === 'string' ? body.templateKey : undefined;
  const clientRole = (body.role || {}) as {
    title?: string; department?: string; location?: string;
    experience?: string; qualification?: string; skills?: string[];
  };

  try {
    const db = await getDb(request);
    let title = clientRole.title || '';
    let department = clientRole.department || '';
    const location = clientRole.location || '';
    let experience = clientRole.experience || '';
    let qualification = clientRole.qualification || '';
    let skills: string[] = Array.isArray(clientRole.skills) ? clientRole.skills.filter((s) => typeof s === 'string') : [];

    // Prefer server-side requisition data when available (single source of
    // truth). NOTE: Requisition has no Prisma `branch` relation (the list API
    // resolves branches manually) — location comes from the client payload.
    if (requisitionId) {
      const req = await db.requisition.findUnique({
        where: { id: requisitionId },
        select: {
          positionTitle: true, designation: { select: { title: true } },
          department: { select: { name: true } },
          skillsRequired: true, experienceRequired: true, qualification: true,
        },
      }).catch(() => null);
      if (req) {
        title = req.designation?.title || req.positionTitle || title;
        department = req.department?.name || department;
        experience = req.experienceRequired || experience;
        qualification = req.qualification || qualification;
        const reqSkills = (req.skillsRequired || '').split(',').map((s) => s.trim()).filter(Boolean);
        if (reqSkills.length > 0) skills = reqSkills;
        // location stays client-supplied (branch is not a Prisma relation)
      }
    }

    // Company name for the "About the company" section
    let companyName = '';
    try {
      const tenant = await getPlatformDb().tenant.findUnique({
        where: { id: decoded.tenantId as string },
        select: { name: true },
      });
      companyName = tenant?.name || '';
    } catch { /* non-fatal */ }

    // Deterministic fallback/base (also used when the AI is unavailable)
    const base = buildRoleTemplate(
      { title, department, location, experience, qualification, skills },
      templateKey,
      companyName || undefined,
    );

    const skillLine = skills.length > 0 ? skills.map((s) => `- ${s}`).join('\n') : '- (none listed)';
    const prompt = `You are an expert recruitment copywriter. Draft a job advert for the role below.

ROLE
- Title: ${title || 'Unspecified'}
- Department: ${department || 'Unspecified'}
- Location: ${location || 'Unspecified'}
- Experience required: ${experience || 'Unspecified'}
- Qualification: ${qualification || 'Unspecified'}
- Skills: 
${skillLine}

TEMPLATE ALREADY AUTO-CREATED FOR THIS ROLE (use it as the factual baseline, improve wording, keep every heading EXACTLY as written):
About the company: ${base.about}
Role Review: ${base.review}
What you will do: ${base.doing}
Basic qualifications: ${base.looking}
Preferred Qualifications: ${base.preferred}
Our commitment to you: ${base.commitment}

RULES
1. Return STRICT JSON only (no markdown fences, no commentary).
2. JSON shape: {"about": string, "review": string, "doing": string, "looking": string, "preferred": string, "commitment": string}
3. Keep the section keys exactly as shown. "doing", "looking" and "preferred" are bullet lists: one bullet per line, each line starting with "- ".
4. Base qualifications and responsibilities on the skills and facts above — do not invent tools, vendors or numbers that are not listed.
5. Professional, concise, human tone. No placeholders like [Company].`;

    const zai = await ZAI.create();
    const response = await zai.chat.completions.create({
      messages: [
        { role: 'system' as const, content: 'You write job adverts. Always answer with strict JSON matching the requested shape.' },
        { role: 'user' as const, content: prompt },
      ],
      stream: false,
    });

    const raw = response?.choices?.[0]?.message?.content || '';
    const jsonText = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    let parsed: Partial<AdvertSections> = {};
    try {
      parsed = JSON.parse(jsonText) as Partial<AdvertSections>;
    } catch {
      // Non-JSON reply — try to salvage sections by headings
      parsed = parseAdvert(raw);
    }

    const pick = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
    const sections: AdvertSections & { description?: string } = {
      about: pick(parsed.about, base.about),
      review: pick(parsed.review, base.review),
      doing: pick(parsed.doing, base.doing),
      looking: pick(parsed.looking, base.looking),
      preferred: pick(parsed.preferred, base.preferred),
      commitment: pick(parsed.commitment, base.commitment),
    };

    return NextResponse.json({ sections, description: composeAdvert(sections), source: 'ai' });
  } catch (err) {
    // AI unavailable — deterministic template still fills the advert
    const role = {
      title: clientRole.title, department: clientRole.department, location: clientRole.location,
      experience: clientRole.experience, qualification: clientRole.qualification, skills: clientRole.skills,
    };
    const base = buildRoleTemplate(role, templateKey);
    return NextResponse.json({ sections: base, description: composeAdvert(base), source: 'template', note: err instanceof Error ? err.message.slice(0, 200) : 'ai-failed' });
  }
}
