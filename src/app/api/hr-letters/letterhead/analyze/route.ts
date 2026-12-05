import { NextResponse } from 'next/server';
import { resolveCompanyScope } from '@/lib/companyScope';
import { ensureLetterSchema, resolveLetterCompanyId } from '@/lib/hr-letters';
import { getZAI } from '@/lib/zai';
import { LETTER_TYPES } from '@/lib/hr-letters-catalog';
import { getDb } from '@/lib/tenant-db';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
export async function OPTIONS() { return NextResponse.json({}, { headers }); }

export interface ExtractedLetterhead {
  companyName?: string;
  addressLines?: string;
  contactLines?: string;
  signatureName?: string;
  signatureTitle?: string;
  accentColor?: string;
}

export interface TemplateDraft {
  name?: string;
  type?: string;
  subject?: string;
  body?: string;
}

/* ── deterministic regex extractor (AI fallback / cross-check) ─────────── */

const TITLE_WORD_RE = /\b(FOUNDER\s*&?\s*CEO|CEO|CHIEF EXECUTIVE OFFICER|MANAGING DIRECTOR|DIRECTOR|HR\s*MANAGER|HEAD\s*[- ]\s*HR|AUTHORIZED\s*SIGNATORY|AUTHORISED\s*SIGNATORY|PRESIDENT|GENERAL\s*MANAGER)\b/i;

/**
 * Text-order-agnostic extraction: letterhead text can appear at the START or
 * the END of the extracted stream (it depends on the PDF content-stream
 * z-order), so nothing may assume "header comes first". Lines near the
 * website/e-mail line carry the address; the signature pair sits after the
 * "For <COMPANY>" line near the document tail.
 */
function extractWithRegex(text: string): ExtractedLetterhead {
  const out: ExtractedLetterhead = {};
  const clean = String(text || '').replace(/\r/g, '');
  const lines = clean.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return out;

  const email = clean.match(/[\w.+-]+@[\w-]+\.[\w.]{2,}/)?.[0];
  const website = clean.match(/(?:https?:\/\/)?www\.[\w-]+(?:\.[\w-]+)+/i)?.[0];
  const phone = clean.match(/\+?\d[\d\s\-/()]{8,}\d/)?.[0]?.trim();

  // ── contact line ──
  const parts: string[] = [];
  if (website) parts.push(website);
  if (email) parts.push(email);
  if (parts.length) out.contactLines = parts.join('  ·  ');

  // ── company name: standalone line carrying a company suffix; prefer the
  //    mixed-case printing over an ALL-CAPS body mention or a 'For …' line
  const isCompanyish = (l: string) =>
    /\b(pvt\.?|ltd\.?|limited|llp|llc|inc\.?)\b/i.test(l)
    && l.length < 70
    && !/^for\s/i.test(l)
    && !l.includes('@')
    && !(website && l.includes(website.replace(/^https?:\/\//, '')))
    && !/letter|certificate|certificate|concern|confirmation|effective|group company/i.test(l);
  const candidates = lines.filter(isCompanyish);
  const company = candidates.find((l) => l !== l.toUpperCase()) || candidates[0];
  if (company) out.companyName = company.replace(/\s{2,}/g, ' ');

  // ── address: address-looking lines close to the website / e-mail lines ──
  const anchor = lines.findIndex((l) => (email && l.includes(email)) || (website && l.includes(website.replace(/^https?:\/\//, ''))));
  const looksAddress = (l: string) =>
    /\d/.test(l) && /[,.]/.test(l)
    && !l.includes('@')
    && !(website && l.includes(website.replace(/^https?:\/\//, '')))
    && !/^date/i.test(l)
    && !/^for\s/i.test(l)
    && !TITLE_WORD_RE.test(l)
    && !/^\+?[\d\s\-/()]+$/.test(l);
  if (anchor !== -1) {
    const windowLines = lines.slice(Math.max(0, anchor - 4), anchor + 8);
    const addr = windowLines.filter(looksAddress).slice(0, 3)
      .map((l) => l.replace(/[,/]?\s*\d{1,2}\s+[A-Za-z]+\.?,?\s+\d{4}\s*$/, '').trim()) // strip trailing dates
      .filter(Boolean)
      .join('\n');
    if (addr) out.addressLines = addr;
  }
  if (out.addressLines && phone && !/\bph\b|phone|mobile/i.test(out.addressLines)) {
    out.addressLines = `${out.addressLines}\nPh: ${phone}`;
  }

  // ── signature: the "For <COMPANY>" line, then name, then title ──
  const forIdx = lines.findLastIndex((l) => /^for\s+[A-Za-z]/.test(l) && l.length < 80);
  if (forIdx !== -1) {
    const after = lines.slice(forIdx + 1, forIdx + 4);
    const nameLine = after.find((l) => /^[A-Z][A-Za-z .&'-]{5,60}$/.test(l) && !TITLE_WORD_RE.test(l) && !/\b(pvt|ltd|limited|llp)\b/i.test(l) && !l.includes('@') && /\s/.test(l.trim()));
    if (nameLine) out.signatureName = nameLine.trim();
    const titleLine = after.find((l) => TITLE_WORD_RE.test(l));
    if (titleLine) out.signatureTitle = (titleLine.match(TITLE_WORD_RE)![0]).toUpperCase();
  } else {
    // fallback: CAPS name directly above a title keyword near the tail
    const tail = lines.slice(-20);
    const tIdx = tail.findIndex((l) => TITLE_WORD_RE.test(l) && l.length < 60);
    if (tIdx > 0 && /^[A-Z][A-Z .&'-]{5,60}$/.test(tail[tIdx - 1])) {
      out.signatureName = tail[tIdx - 1].trim();
      out.signatureTitle = (tail[tIdx].match(TITLE_WORD_RE)![0]).toUpperCase();
    }
  }
  return out;
}

/* ── AI structuring of the sample text ─────────────────────────────────── */

const SYSTEM = `You are a letterhead parser for an HRMS letter engine. You receive the raw text of a company letter or letterhead (extracted from an uploaded sample) and MUST return ONLY valid JSON — no markdown fences, no commentary — with this exact shape:
{"companyName":"exact printed company name","addressLines":"registered office address as one block (keep any phone as 'Ph: ...' on its own line inside addressLines)","contactLines":"website  ·  e-mail on a single line separated by ' · '; omit missing pieces","signatureName":"full name of the signing authority in CAPS if visible","signatureTitle":"their title in CAPS if visible (e.g. FOUNDER & CEO, HR MANAGER)","notes":"one short sentence about anything unclear"}
Rules: copy the values EXACTLY as printed (spelling, punctuation); use "" for anything not present; never invent data.`;

function parseJsonLoose<T>(raw: string): T | null {
  const jsonText = String(raw || '').replace(/```json|```/g, '').trim();
  const start = jsonText.indexOf('{');
  const end = jsonText.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(jsonText.slice(start, end + 1)) as T; } catch { return null; }
}

async function aiStructure(sampleText: string, hint?: string): Promise<{ extracted: ExtractedLetterhead; source: 'ai' } | null> {
  try {
    const zai = await getZAI();
    if (!zai) return null;
    const res = await zai.chat.completions.create({
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: [hint ? `Context from the uploader: ${hint}` : '', 'Sample letter text:', sampleText.slice(0, 6000)].filter(Boolean).join('\n') },
      ],
      stream: false,
      temperature: 0.1,
      max_tokens: 700,
      thinking: { type: 'disabled' },
    });
    const parsed = parseJsonLoose<ExtractedLetterhead>(res?.choices?.[0]?.message?.content || '');
    if (!parsed) return null;
    return { extracted: parsed, source: 'ai' };
  } catch {
    return null;
  }
}

async function aiTemplateDraft(sampleText: string, companyName: string): Promise<TemplateDraft | null> {
  const codes = LETTER_TYPES.map((t) => t.code).join(', ');
  try {
    const zai = await getZAI();
    if (!zai) return null;
    const res = await zai.chat.completions.create({
      messages: [
        { role: 'system', content: `You are an HR document drafter. From the supplied sample letter text, produce a reusable letter TEMPLATE. Return ONLY valid JSON: {"name":"short template name","type":"one of [${codes}]","subject":"subject line with {{mergeFields}}","body":"HTML body using only <p>, <strong>, <br/> tags; replace company-specific values with {{snake_case}} merge fields (e.g. {{candidateName}}, {{designation}}, {{ctc}}); keep the letter's structure, clauses and tone; do NOT include the signatory name/title block at the end — the company letterhead prints it automatically"}.` },
        { role: 'user', content: `Company: ${companyName || '(unknown)'}.\nSample letter text:\n${sampleText.slice(0, 6000)}` },
      ],
      stream: false,
      temperature: 0.3,
      max_tokens: 1600,
      thinking: { type: 'disabled' },
    });
    const draft = parseJsonLoose<TemplateDraft>(res?.choices?.[0]?.message?.content || '');
    if (draft && draft.body && LETTER_TYPES.some((t) => t.code === draft.type)) return draft;
    return null;
  } catch {
    return null;
  }
}

/* ── PDF text extraction ───────────────────────────────────────────────── */

async function pdfToText(pdfBase64: string): Promise<string> {
  const buf = Buffer.from(String(pdfBase64).replace(/^data:application\/pdf;base64,/, ''), 'base64');
  if (!buf.length) throw new Error('empty pdf');
  // R81d — unpdf: the serverless-friendly pdfjs bundle (ships its own worker,
  // no node_modules tracing pitfalls on Vercel).
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text || '');
}

/**
 * POST /api/hr-letters/letterhead/analyze — R81 AI letterhead builder.
 * Upload a sample letter (PDF, base64) or paste its text; the AI structures
 * it into letterhead fields (company name, address, website/e-mail line,
 * signatory) and can also draft a reusable letter template from the sample.
 * Body: { pdfBase64?, text?, hint?, draftTemplate?, companyId? }
 */
export async function POST(request: Request) {
  const db = await getDb(request);
  try {
    const scope = await resolveCompanyScope(request);
    if (!scope) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    if (scope.scope === 'self') return NextResponse.json({ error: 'Only administrators can configure the letterhead' }, { status: 403, headers });
    await ensureLetterSchema(db);
    const body = await request.json().catch(() => ({}));

    let sampleText = String(body.text || '').trim();
    let pdfNote = '';
    if (!sampleText && body.pdfBase64) {
      try {
        sampleText = (await pdfToText(String(body.pdfBase64))).trim();
      } catch (e) {
        pdfNote = `PDF text extraction failed (${(e as Error)?.message || 'error'}) — paste the letter text instead.`;
      }
    }
    if (!sampleText) {
      return NextResponse.json({ error: pdfNote || 'Nothing to analyse — upload a PDF or paste the sample letter text.' }, { status: 400, headers });
    }
    if (sampleText.length < 30) {
      return NextResponse.json({ error: 'The sample text is too short to structure — upload the full sample letter.' }, { status: 400, headers });
    }

    // 1) AI structuring (text-only chat), 2) deterministic regex fallback.
    // Merge: the AI answer is authoritative — a key it returned EMPTY stays
    // empty (e.g. it correctly ignores "HR MANAGER" appearing as a job
    // designation inside an offer letter); regex only fills keys the AI
    // omitted entirely, and is used alone when the AI call failed.
    const ai = await aiStructure(sampleText, typeof body.hint === 'string' ? body.hint : undefined);
    const regex = extractWithRegex(sampleText);
    const extracted: ExtractedLetterhead = {};
    if (ai) {
      for (const key of ['companyName', 'addressLines', 'contactLines', 'signatureName', 'signatureTitle', 'accentColor'] as const) {
        const aiVal = (ai.extracted as Record<string, unknown>)[key];
        const val = String(aiVal ?? '').trim();
        if (val) (extracted as Record<string, string>)[key] = val;
        else if (!(key in ai.extracted) && regex[key]) (extracted as Record<string, string>)[key] = regex[key]!;
      }
    } else {
      Object.assign(extracted, regex);
    }
    if (!Object.keys(extracted).length) {
      return NextResponse.json({ error: 'Could not structure the sample — fill the letterhead manually.' }, { status: 422, headers });
    }
    delete (extracted as Record<string, unknown>).notes;

    // Optional: draft a reusable letter template from the same sample.
    let templateDraft: TemplateDraft | null = null;
    if (body.draftTemplate !== false && sampleText.length > 300) {
      templateDraft = await aiTemplateDraft(sampleText, extracted.companyName || '');
    }

    return NextResponse.json({
      extracted,
      source: ai ? 'ai' : 'regex',
      templateDraft,
      charactersAnalysed: sampleText.length,
      note: pdfNote || undefined,
    }, { headers });
  } catch (e) {
    console.error('POST /api/hr-letters/letterhead/analyze error:', e);
    return NextResponse.json({ error: 'Letterhead analysis failed' }, { status: 500, headers });
  }
}
