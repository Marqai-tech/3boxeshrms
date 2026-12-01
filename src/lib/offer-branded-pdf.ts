/**
 * Shared branded offer-letter PDF builder (server-side, jsPDF).
 *
 * Extracted from /api/offers/[id]/generate-branded-pdf so that BOTH the
 * explicit "Generate Branded PDF" endpoint and the "Send offer" endpoint
 * can produce the exact same branded letter. This closes the workflow gap
 * where Send demanded a generated PDF that no screen in the approved state
 * ever created.
 *
 * What it does:
 *   1. Loads tenant branding (OfferBranding) — logo, colors, contacts, signatory.
 *   2. Loads the template attached to the offer (offer.templateId) when present;
 *      falls back to a sensible default letter body when no template is attached
 *      or the template lookup fails.
 *   3. Renders the template body ({{placeholders}}) with the offer's data.
 *   4. Draws a real A4 PDF (header, accent rule, body with page breaks,
 *      signature block, candidate acceptance line, branded footer).
 *   5. Persists the result on the Offer row (generatedPdfUrl + generatedAt)
 *      so the Send pre-flight check passes.
 *
 * Guarantees:
 *   - NEVER throws for missing branding/template — falls back gracefully.
 *   - Persistence failures are logged but do not fail generation.
 */

interface BrandedOfferRow {
  id: string;
  candidateName: string | null;
  candidateEmail: string | null;
  position: string | null;
  department?: string | null;
  offeredSalary: number | null;
  offeredCurrency: string | null;
  offeredCTC?: number | null;
  salaryBreakdown?: string | null;
  joiningDate: string | Date | null;
  probationPeriod?: number | null;
  reportingTo?: string | null;
  status: string;
  templateId?: string | null;
}

interface BrandingRow {
  tenantId?: string;
  logo?: string | null;
  companyName?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  colors?: string | null;
  signature?: string | null;
  signatoryName?: string | null;
  signatoryDesignation?: string | null;
  defaultFooterText?: string | null;
  legalNotice?: string | null;
  version?: number;
}

interface TemplateRow {
  id: string;
  name?: string;
  body: string;
  country?: string;
  language?: string;
}

export interface BrandedPdfResult {
  pdfDataUrl: string;
  pageCount: number;
  templateId: string | null;
  templateName: string | null;
  usedDefaultBody: boolean;
  brandingVersion: number;
  persisted: boolean;
}

interface MinimalDb {
  $queryRawUnsafe: (query: string, ...params: unknown[]) => Promise<unknown[]>;
  $executeRawUnsafe: (query: string, ...params: unknown[]) => Promise<number | unknown>;
}

interface ColorSet { primary: string; secondary: string; }

function parseColors(s?: string | null): ColorSet {
  if (!s) return { primary: '#10b981', secondary: '#0f172a' };
  try {
    const p = JSON.parse(s);
    return {
      primary: typeof p.primary === 'string' ? p.primary : '#10b981',
      secondary: typeof p.secondary === 'string' ? p.secondary : '#0f172a',
    };
  } catch {
    return { primary: '#10b981', secondary: '#0f172a' };
  }
}

// Convert hex color (#RRGGBB) → RGB array
function hexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) return [16, 185, 129]; // fallback emerald
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return [Number.isFinite(r) ? r : 16, Number.isFinite(g) ? g : 185, Number.isFinite(b) ? b : 129];
}

// Format ISO date → "15 November 2026"
function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric', month: 'long', year: 'numeric',
    });
  } catch { return String(iso); }
}

// Format currency like "INR 1,200,000"
function formatMoney(amount: number | null | undefined, currency: string): string {
  if (amount == null) return '—';
  return `${currency} ${amount.toLocaleString('en-IN')}`;
}

// Strip {{placeholders}} out of a template body and replace with offer values.
// ISSUE (offer mgmt): the Create-Offer wizard collects CTC + fixed pay +
// variable pay + joining bonus, but the renderer only knew {{salary}}/{{ctc}}
// — so any template using the breakdown placeholders showed raw {{fixedPay}}.
// Every wizard field is now substituted, and any UNKNOWN leftover placeholder
// is stripped so the letter never shows raw braces.
function renderTemplate(
  body: string,
  offer: BrandedOfferRow,
  branding: BrandingRow,
): string {
  // Wizard breakdown (Step 3) is stored as JSON on the offer row.
  let fixedPay = 0, variablePay = 0, joiningBonus = 0;
  try {
    const bd = JSON.parse((offer as any).salaryBreakdown || '{}');
    fixedPay = Number(bd.fixedPay || 0);
    variablePay = Number(bd.variablePay || 0);
    joiningBonus = Number(bd.joiningBonus || bd.bonus || 0);
  } catch { /* free-text breakdown — defaults apply */ }

  const currency = offer.offeredCurrency || 'INR';
  const ctcValue = offer.offeredCTC != null
    ? Number(offer.offeredCTC)
    : (Number(offer.offeredSalary || 0) * 12);
  const monthlySalary = Number(offer.offeredSalary || 0);
  const fixedPlusVariable = fixedPay + variablePay;

  // Template placeholders render BARE numbers (no currency prefix) — the
  // template itself decides how to display currency via the {{currency}}
  // placeholder. This avoids the "INR INR 17,00,000" double-prefix that
  // showed up in templates written as "{{currency}} {{ctc}}".
  const num = (n: number) => (n > 0 ? n.toLocaleString('en-IN') : '—');

  const replacements: Record<string, string> = {
    candidateName: offer.candidateName || '',
    candidateEmail: offer.candidateEmail || '',
    position: offer.position || '',
    department: offer.department || '—',
    location: '—',
    employmentType: 'Full-time',
    salary: num(monthlySalary),
    monthly: num(monthlySalary),
    monthlySalary: num(monthlySalary),
    ctc: num(ctcValue),
    ctcPerAnnum: num(ctcValue),
    annualCTC: num(ctcValue),
    fixedPay: num(fixedPay),
    variablePay: num(variablePay),
    joiningBonus: num(joiningBonus),
    fixedPlusVariable: num(fixedPlusVariable),
    currency,
    joiningDate: formatDate(offer.joiningDate),
    probationDays: String(offer.probationPeriod || 90),
    reportingTo: offer.reportingTo || '—',
    noticePeriod: '30 days',
    companyName: branding.companyName || '',
    companyAddress: branding.address || '',
    companyEmail: branding.email || '',
    companyPhone: branding.phone || '',
    companyWebsite: branding.website || '',
    offerDate: formatDate(new Date().toISOString()),
    expiryDate: formatDate(new Date(Date.now() + 7 * 86400000).toISOString()),
  };
  let out = body;
  for (const [key, val] of Object.entries(replacements)) {
    out = out.replace(new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, 'g'), val);
  }
  // Any remaining {{unknown}} placeholders → stripped (never show raw braces)
  out = out.replace(/\{\{\s*[A-Za-z0-9_]+\s*\}\}/g, '');
  return out;
}

function defaultLetterBody(offer: BrandedOfferRow): string {
  return `Dear ${offer.candidateName},

We are delighted to extend you an offer of employment for the position of ${offer.position}${offer.department ? ` in our ${offer.department} department` : ''}.

Your employment will commence on ${formatDate(offer.joiningDate)}, subject to the terms and conditions outlined below.

Compensation:
• Monthly Salary: ${formatMoney(offer.offeredSalary, offer.offeredCurrency || 'INR')}
• Annual CTC: ${offer.offeredCTC != null ? formatMoney(offer.offeredCTC, offer.offeredCurrency || 'INR') : formatMoney((offer.offeredSalary || 0) * 12, offer.offeredCurrency || 'INR')}
• Currency: ${offer.offeredCurrency || 'INR'}

Terms:
• Probation Period: ${offer.probationPeriod || 90} days
• Reporting To: ${offer.reportingTo || 'To be assigned'}
• Notice Period: 30 days

Please review this offer carefully. If you accept, kindly sign and return a copy of this letter by ${formatDate(new Date(Date.now() + 7 * 86400000).toISOString())}.

We look forward to welcoming you to the team!`;
}

/** Render the footer on the current page: legal notice (left) + page number (right) */
function addFooter(
  doc: import('jspdf').jsPDF,
  branding: BrandingRow,
  margin: number,
  pageWidth: number,
  pageHeight: number,
  pageNum: number,
  pageCount?: number,
) {
  const y = pageHeight - 30;

  // Footer accent line
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.5);
  doc.line(margin, y - 12, pageWidth - margin, y - 12);

  // Left: legal notice or default footer text
  doc.setFontSize(8);
  doc.setTextColor(120, 120, 120);
  doc.setFont('helvetica', 'normal');
  const footerText = branding.defaultFooterText || branding.legalNotice ||
    'This offer is confidential and intended solely for the named recipient.';
  const wrapped = doc.splitTextToSize(footerText, pageWidth - 2 * margin - 100) as string[];
  wrapped.forEach((line: string, i: number) => {
    doc.text(line, margin, y - 4 + i * 10);
  });

  // Right: page number
  const pageLabel = pageCount ? `Page ${pageNum} of ${pageCount}` : `Page ${pageNum}`;
  doc.text(pageLabel, pageWidth - margin - 60, y - 4);

  // Right: company website
  if (branding.website) {
    doc.text(branding.website, pageWidth - margin - 60, y + 8);
  }
}

/**
 * Build the branded PDF for an offer and persist it on the Offer row.
 * Loads branding + template from the given tenant DB; falls back to a
 * default letter body when no template is attached.
 */
export async function generateBrandedPdfForOffer(
  db: MinimalDb,
  tenantId: string,
  offer: BrandedOfferRow,
): Promise<BrandedPdfResult> {
  // 1. Load branding (best-effort — table may not exist)
  let branding: BrandingRow = {
    tenantId, logo: null, companyName: null, address: null, email: null,
    phone: null, website: null, colors: null, signature: null,
    signatoryName: null, signatoryDesignation: null,
    defaultFooterText: null, legalNotice: null, version: 0,
  };
  try {
    const brandRows = await db.$queryRawUnsafe(
      `SELECT * FROM "OfferBranding" WHERE "tenantId" = $1 LIMIT 1`,
      tenantId,
    ) as BrandingRow[];
    if (brandRows.length > 0) branding = { ...branding, ...brandRows[0] };
  } catch { /* table may not exist yet — defaults apply */ }

  // 2. Load template (if the offer has one attached)
  let template: TemplateRow | null = null;
  if (offer.templateId) {
    try {
      const tplRows = await db.$queryRawUnsafe(
        `SELECT * FROM "OfferTemplate" WHERE "id" = $1 LIMIT 1`,
        offer.templateId,
      ) as TemplateRow[];
      if (tplRows.length > 0) template = tplRows[0];
    } catch { /* template lookup is best-effort */ }
  }

  // 3. Generate PDF with jsPDF
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const colors = parseColors(branding.colors);
  const [pr, pg, pb] = hexToRgb(colors.primary);
  const [sr, sg, sb] = hexToRgb(colors.secondary);

  // ─── Header (top of page 1) ───
  let y = margin;

  // Logo (if present as data URL)
  if (branding.logo && branding.logo.startsWith('data:image/')) {
    try {
      const m = branding.logo.match(/^data:image\/(\w+);base64,(.+)$/);
      if (m) {
        const fmt = m[1] === 'png' ? 'PNG' : m[1] === 'jpg' || m[1] === 'jpeg' ? 'JPEG' : 'PNG';
        const imgData = m[2];
        const logoSize = 50;
        doc.addImage(imgData, fmt, margin, y, logoSize, logoSize, undefined, 'FAST');
      }
    } catch { /* image add failed — continue */ }
  }

  // Company name + contact (right of logo)
  const headerX = branding.logo ? margin + 60 : margin;
  doc.setFontSize(16);
  doc.setTextColor(sr, sg, sb);
  doc.setFont('helvetica', 'bold');
  doc.text(branding.companyName || 'Company Name', headerX, y + 14);

  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);
  doc.setFont('helvetica', 'normal');
  const contactLines: string[] = [];
  if (branding.address) contactLines.push(branding.address);
  const contactInfo = [
    branding.email, branding.phone, branding.website,
  ].filter(Boolean).join(' · ');
  if (contactInfo) contactLines.push(contactInfo);
  contactLines.forEach((line, i) => {
    doc.text(line, headerX, y + 28 + i * 11);
  });

  // Horizontal accent rule
  y += 60;
  doc.setDrawColor(pr, pg, pb);
  doc.setLineWidth(2);
  doc.line(margin, y, pageWidth - margin, y);

  // ─── Title ───
  y += 30;
  doc.setFontSize(20);
  doc.setTextColor(sr, sg, sb);
  doc.setFont('helvetica', 'bold');
  doc.text('Offer of Employment', margin, y);

  y += 20;
  doc.setFontSize(10);
  doc.setTextColor(80, 80, 80);
  doc.setFont('helvetica', 'normal');
  doc.text(`Offer Date: ${formatDate(new Date().toISOString())}`, margin, y);
  doc.text(`Reference: OFF-${offer.id.slice(-8).toUpperCase()}`, pageWidth - margin - 150, y);

  // ─── Body ───
  y += 25;
  doc.setFontSize(11);
  doc.setTextColor(20, 20, 20);

  // If we have a template body, render it; otherwise use a default body
  const usedDefaultBody = !template?.body;
  let bodyText: string = template?.body
    ? renderTemplate(template.body, offer, branding)
    : defaultLetterBody(offer);

  // Strip HTML tags from template body if present
  bodyText = bodyText
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

  // 2026-12 offer-mgmt fix: if the wizard collected a pay breakdown
  // (fixed / variable / joining bonus) and the template body doesn't render
  // it via placeholders, append a compact breakdown block so the candidate
  // always sees the full compensation picture (HR's "auto-fill into the
  // template" requirement — works for pre-created AND blank templates).
  let fixedPay = 0, variablePay = 0, joiningBonus = 0;
  try {
    const bd = JSON.parse((offer as any).salaryBreakdown || '{}');
    fixedPay = Number(bd.fixedPay || 0);
    variablePay = Number(bd.variablePay || 0);
    joiningBonus = Number(bd.joiningBonus || bd.bonus || 0);
  } catch { /* free-text breakdown — skip */ }
  const hasBreakdown = fixedPay > 0 || variablePay > 0 || joiningBonus > 0;
  const templateShowsBreakdown = /fixedPay|variablePay|joiningBonus|fixedPlusVariable|monthlySalary/i.test(template?.body || '');
  if (hasBreakdown && !templateShowsBreakdown) {
    const cur = offer.offeredCurrency || 'INR';
    const parts: string[] = [];
    if (fixedPay > 0) parts.push(`Fixed Pay (per year): ${formatMoney(fixedPay, cur)}`);
    if (variablePay > 0) parts.push(`Variable Pay (per year): ${formatMoney(variablePay, cur)}`);
    if (joiningBonus > 0) parts.push(`Joining Bonus: ${formatMoney(joiningBonus, cur)}`);
    if (parts.length > 0) {
      bodyText += `\n\nCompensation Breakdown:\n• ${parts.join('\n• ')}`;
    }
  }

  // Render body with automatic page breaks
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const lineHeight = 14;
  const bodyWidth = pageWidth - 2 * margin;
  const paragraphs = bodyText.split('\n');

  for (const para of paragraphs) {
    if (!para.trim()) { y += lineHeight / 2; continue; }
    const wrapped = doc.splitTextToSize(para, bodyWidth) as string[];
    for (const line of wrapped) {
      if (y > pageHeight - margin - 60) {
        // Page break — add footer, then new page
        addFooter(doc, branding, margin, pageWidth, pageHeight, 1);
        doc.addPage();
        y = margin;
      }
      doc.text(line, margin, y);
      y += lineHeight;
    }
  }

  // ─── Signature section ───
  y += 40;
  if (y > pageHeight - margin - 100) {
    addFooter(doc, branding, margin, pageWidth, pageHeight, 1);
    doc.addPage();
    y = margin;
  }

  doc.setFontSize(10);
  doc.setTextColor(20, 20, 20);
  doc.text('Sincerely,', margin, y);
  y += 30;

  // Signature image (if present)
  if (branding.signature && branding.signature.startsWith('data:image/')) {
    try {
      const m = branding.signature.match(/^data:image\/(\w+);base64,(.+)$/);
      if (m) {
        const fmt = m[1] === 'png' ? 'PNG' : m[1] === 'jpg' || m[1] === 'jpeg' ? 'JPEG' : 'PNG';
        doc.addImage(m[2], fmt, margin, y - 20, 120, 40, undefined, 'FAST');
        y += 30;
      }
    } catch { /* signature image failed — continue without it */ }
  } else {
    y += 20;
  }

  doc.setFont('helvetica', 'bold');
  doc.text(branding.signatoryName || 'Authorized Signatory', margin, y);
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);
  doc.text(branding.signatoryDesignation || '', margin, y);
  doc.text(branding.companyName || '', margin, y + 12);

  // ─── Candidate acceptance line ───
  y += 50;
  if (y > pageHeight - margin - 60) {
    addFooter(doc, branding, margin, pageWidth, pageHeight, 1);
    doc.addPage();
    y = margin;
  }
  doc.setFontSize(10);
  doc.setTextColor(20, 20, 20);
  doc.setFont('helvetica', 'bold');
  doc.text('Candidate Acceptance:', margin, y);
  y += 20;
  doc.setFont('helvetica', 'normal');
  doc.setDrawColor(150, 150, 150);
  doc.line(margin, y, margin + 250, y);
  doc.text(`${offer.candidateName}`, margin, y + 14);
  doc.text(`${offer.candidateEmail}`, margin, y + 28);

  // ─── Final footer with page number on every page ───
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    addFooter(doc, branding, margin, pageWidth, pageHeight, i, pageCount);
  }

  // 4. Output as data URL
  const pdfDataUrl = doc.output('datauristring');

  // 5. Persist PDF URL + metadata on the offer row (best-effort)
  let persisted = true;
  try {
    await db.$executeRawUnsafe(
      `UPDATE "Offer" SET "generatedPdfUrl" = $2, "generatedAt" = NOW(), "updatedAt" = NOW()
       WHERE "id" = $1`,
      offer.id, pdfDataUrl,
    );
  } catch (e) {
    // generatedAt column may not exist yet — try ALTER + retry
    try {
      await db.$executeRawUnsafe(`ALTER TABLE "Offer" ADD COLUMN IF NOT EXISTS "generatedAt" TIMESTAMP(3)`);
      await db.$executeRawUnsafe(
        `UPDATE "Offer" SET "generatedPdfUrl" = $2, "generatedAt" = NOW(), "updatedAt" = NOW() WHERE "id" = $1`,
        offer.id, pdfDataUrl,
      );
    } catch {
      persisted = false;
      console.error('[offer-branded-pdf] failed to persist generatedPdfUrl:', e instanceof Error ? e.message : e);
    }
  }

  return {
    pdfDataUrl,
    pageCount,
    templateId: template?.id || null,
    templateName: template?.name || null,
    usedDefaultBody,
    brandingVersion: branding.version || 0,
    persisted,
  };
}
