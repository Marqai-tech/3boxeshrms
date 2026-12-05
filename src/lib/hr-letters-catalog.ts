/**
 * HR Letters — pure catalog + rendering (CLIENT-SAFE, no server imports).
 *
 * The AI generator and DB access live in src/lib/hr-letters.ts (server-only);
 * everything here is importable from client components.
 */

export interface LetterTypeMeta {
  code: string;
  label: string;
  module: string | null;
  moduleLabel: string | null;
  description: string;
  fields: Array<{ key: string; label: string }>;
}

export const LETTER_TYPES: LetterTypeMeta[] = [
  { code: 'offer_letter', label: 'Offer Letter', module: 'recruitment', moduleLabel: 'Recruitment (ATS)', description: 'Issued to a candidate from the recruitment module', fields: [
    { key: 'candidateName', label: 'Candidate Name' }, { key: 'jobTitle', label: 'Job Title' }, { key: 'department', label: 'Department' },
    { key: 'ctc', label: 'Annual CTC' }, { key: 'joiningDate', label: 'Joining Date' }, { key: 'offerDate', label: 'Offer Date' }, { key: 'validUntil', label: 'Offer Valid Until' },
    // R79 — MarqAI offer-letter format extras (candidate address line, place
    // of posting, training/probation duration)
    { key: 'candidateLocation', label: 'Candidate Location' }, { key: 'postingLocation', label: 'Place of Posting' }, { key: 'probationMonths', label: 'Training / Probation Period' },
  ] },
  { code: 'appointment_letter', label: 'Appointment Letter', module: 'onboarding', moduleLabel: 'Onboarding', description: 'Issued to a new hire from the onboarding module', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'department', label: 'Department' },
    { key: 'joiningDate', label: 'Joining Date' }, { key: 'ctc', label: 'Annual CTC' }, { key: 'probationMonths', label: 'Probation (months)' }, { key: 'reportingTo', label: 'Reporting To' }, { key: 'employeeCode', label: 'Employee Code' },
  ] },
  // R79 — employment confirmation & group-company continuation certificate for
  // EXISTING employees (service continuity from a group company + accommodation
  // address verification, e.g. visa/lease/bank documentation).
  { code: 'employment_confirmation', label: 'Employment Confirmation Letter', module: null, moduleLabel: null, description: 'Employment confirmation & continuation letter for existing employees (group-company service continuity + address verification)', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'employeeCode', label: 'Employee ID' }, { key: 'designation', label: 'Designation' },
    { key: 'effectiveDate', label: 'Employment Effective From' }, { key: 'groupCompanyName', label: 'Group Company (continuity from)' }, { key: 'yearsWithGroup', label: 'Years with Group Company' },
    { key: 'accommodationAddress', label: 'Accommodation Address' }, { key: 'accommodationEffectiveFrom', label: 'Accommodation Effective From' }, { key: 'accommodationValidUntil', label: 'Accommodation Valid Until' },
  ] },
  { code: 'recommendation_letter', label: 'Recommendation Letter', module: null, moduleLabel: null, description: 'Reference/recommendation for a current or past employee', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'department', label: 'Department' },
    { key: 'employmentPeriod', label: 'Employment Period' }, { key: 'remarks', label: 'Remarks' },
  ] },
  { code: 'experience_letter', label: 'Experience Letter', module: null, moduleLabel: null, description: 'Employment experience certificate', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'department', label: 'Department' },
    { key: 'employmentPeriod', label: 'Employment Period' }, { key: 'lastWorkingDate', label: 'Last Working Date' },
  ] },
  { code: 'termination_letter', label: 'Termination Letter', module: 'employees', moduleLabel: 'Employee Termination', description: 'Issued from the employee termination module', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'terminationDate', label: 'Termination Date' },
    { key: 'lastWorkingDate', label: 'Last Working Date' }, { key: 'reason', label: 'Reason' }, { key: 'noticePeriodServed', label: 'Notice Period Served' },
  ] },
  { code: 'relieving_letter', label: 'Relieving Letter', module: null, moduleLabel: null, description: 'Confirms relieving duties and last working day', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'resignationDate', label: 'Resignation Date' }, { key: 'lastWorkingDate', label: 'Last Working Date' },
  ] },
  { code: 'full_and_final_settlement', label: 'F&F Settlement Letter', module: 'exit', moduleLabel: 'Exit / F&F Workflow', description: 'Issued from the exit workflow with settlement figures', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'lastWorkingDate', label: 'Last Working Date' },
    { key: 'settlementAmount', label: 'Net Settlement Amount' }, { key: 'earnings', label: 'Earnings (summary)' }, { key: 'deductions', label: 'Deductions (summary)' },
  ] },
  { code: 'salary_certificate', label: 'Salary Certificate', module: null, moduleLabel: null, description: 'Certifies employment and salary details', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'monthlySalary', label: 'Monthly Salary' }, { key: 'annualCtc', label: 'Annual CTC' }, { key: 'purpose', label: 'Purpose' },
  ] },
  { code: 'noc', label: 'No Objection Certificate', module: null, moduleLabel: null, description: 'NOC for passport / visa / higher studies', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'designation', label: 'Designation' }, { key: 'purpose', label: 'Purpose' },
  ] },
  { code: 'transfer_letter', label: 'Transfer Letter', module: null, moduleLabel: null, description: 'Internal transfer order', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'currentDesignation', label: 'Current Designation' }, { key: 'newDesignation', label: 'New Designation' }, { key: 'currentBranch', label: 'Current Branch' }, { key: 'newBranch', label: 'New Branch' }, { key: 'effectiveDate', label: 'Effective Date' },
  ] },
  { code: 'promotion_letter', label: 'Promotion Letter', module: null, moduleLabel: null, description: 'Promotion with revised compensation', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'newDesignation', label: 'New Designation' }, { key: 'currentDesignation', label: 'Current Designation' }, { key: 'revisedCtc', label: 'Revised CTC' }, { key: 'effectiveDate', label: 'Effective Date' },
  ] },
  { code: 'warning_letter', label: 'Warning Letter', module: null, moduleLabel: null, description: 'Formal warning / disciplinary notice', fields: [
    { key: 'employeeName', label: 'Employee Name' }, { key: 'incidentDate', label: 'Incident Date' }, { key: 'details', label: 'Incident Details' },
  ] },
  { code: 'custom', label: 'Custom Letter', module: null, moduleLabel: null, description: 'Any other HR letter — define your own fields', fields: [
    { key: 'recipientName', label: 'Recipient Name' }, { key: 'subjectLine', label: 'Subject' },
  ] },
];

export function letterTypeMeta(code: string): LetterTypeMeta | undefined {
  return LETTER_TYPES.find((t) => t.code === code);
}

export const INTEGRATED_TYPES = LETTER_TYPES.filter((t) => t.module).map((t) => t.code);

export const SIGNATORY_FIELDS = [
  { key: 'signatoryName', label: 'Signatory Name' },
  { key: 'signatoryTitle', label: 'Signatory Title' },
];

const P = (s: string) => `<p>${s}</p>`;
/** R80 — numbered clause with a hanging indent (wrapped lines align under the text). */
const CL = (num: string, text: string) => `<p style="padding-left:22px;text-indent:-22px">${num}&nbsp;&nbsp;${text}</p>`;
const SIGNOFF = '<p>Sincerely,</p><p><strong>{{signatoryName}}</strong><br/>{{signatoryTitle}}</p>';

/** Built-in standard templates — the AI fallback and the no-template default. */
export const DEFAULT_TEMPLATES: Record<string, { subject: string; body: string }> = {
  // R80 — the Marq AI Tech offer-letter format (the attached company PDF):
  // To/Date block, intro line, 15 numbered terms with hanging indents and the
  // duplicate-copy acceptance close. Placeholder styles are inline so the
  // template renders identically inside .lh-body.
  offer_letter: {
    subject: 'Offer of Appointment — {{candidateName}}',
    body: `<div style="display:flex;justify-content:space-between;align-items:flex-end;margin:0 0 14px"><div style="font-size:13.5px"><strong>To :</strong><br/><strong>{{candidateName}}</strong><br/>{{candidateLocation}}</div><div style="text-align:right;padding-bottom:2px"><strong>Date :&nbsp; {{offerDate}}</strong></div></div>`
      + P('With reference to your application and the interview you had with us, we are pleased to offer you an appointment on the following terms and conditions:')
      + CL('1.', `Your appointment will be effective from <strong>{{joiningDate}}</strong>.`)
      + CL('2.', `<strong>DESIGNATION:</strong> You will be designated as \'<strong>{{jobTitle}}</strong>\'.`)
      + CL('3.', `<strong>PLACE OF POSTING:</strong> You will be initially posted in <strong>{{postingLocation}}</strong>. However, your appointment will be subject to the condition that you may be posted and transferred anywhere in India or to any department, office or establishment owned or managed by the department or any group Company, depending upon the exigencies of the Company\'s work.`)
      + CL('4.', `<strong>GROSS SALARY:</strong> As from the joining date, you will be paid a Gross Salary of <strong>INR {{ctc}}/-</strong> per annum on a Cost-To Company basis.`)
      + CL('5.', `<strong>TRAINING &amp; PROBATION:</strong> You will be on training for a period of <strong>{{probationMonths}}</strong> from the date of joining. During your training, the appointment is terminable by giving two months\' notice. You will not be eligible to take leave during the training period. At the end of the training period, if your overall performance is found satisfactory, your appointment will be confirmed in writing. In case, for any reason, confirmation cannot be given, the training period may be extended for a maximum of one further month. Upon confirmation, your appointment is terminable by giving two months\' notice. The management reserves the right to terminate your services at any point during your employment.`)
      + CL('6.', `Your appointment will be subject to the understanding that you will not engage yourself in any other work except with the prior permission of the Company and you will not disclose any information regarding the affairs of the Company which may come to your knowledge during the period of your service, the disclosure of which will be prejudicial to the interest of the Company.`)
      + CL('7.', `This appointment is subject to your being declared medically fit by our medical advisors. At the time of joining, you may be asked to give a declaration of medical status in lieu of medical examination and no relevant information should be left out in this declaration.`)
      + CL('8.', `You will be responsible for the safekeeping and return in good condition and order of all the property of the Company, which may be in your use, custody, care or charge. In the event of loss of any property of the Company in your possession, the Company will have the right to assess on its own basis and recover the damages of all such material from you and take such other action as it deems proper in the event of your failure to account for any such material or property towards Company\'s satisfaction.`)
      + CL('9.', `You will be bound by the rules and regulations of the Company as existing from time to time in regard to conduct discipline, termination, medical and any other matter as though these rules and regulations were part of your terms of appointment.`)
      + CL('10.', `If you absent yourself without leave or remain absent beyond the period of leave originally granted or subsequently extended, you shall be considered as having voluntarily terminated your appointment without giving any notice unless you return to work within 5 days of the commencement of such absence, and give an explanation to the satisfaction of the Management regarding such absence. In such cases, the management has the right to take action as deemed fit.`)
      + CL('11.', `Upon termination of your employment, you will return to the Company, all papers, documents, CDs and any other Company property that might have come into your possession during the course of your employment with the Company and you will not retain any copies or extracts thereof.`)
      + CL('12.', `The Copyright, as per the Copyright Act of any nature whatsoever, in any work carried out by you including idea or concept visualized, artistic or otherwise creative/intellectual work/project undertaking, during the service period shall be the sole property of the Company and you will specifically give up rights, if any, to the same.`)
      + CL('13.', `You will have to enter into non disclosure agreement subsequent to your joining us in the company as per Company norms. You will also have to enter into a Service Bond as per Company rules towards fulfillment of your minimum years of service with the Company.`)
      + CL('14.', `Whenever the company deputes you for any training you will have to execute a service bond and surety bond for such an amount and terms and conditions as may be decided by the company.`)
      + CL('15.', `At the time of joining, you shall submit the documents in proof of age, Qualification, Experience, Salary Certificate on the Basis of CTC drawn with previous Employer (where applicable), Original Reliving letter from the previous employer, 2 passport size color photographs and photocopy of the passport. You shall produce the originals for verification by us.`)
      + P('This letter is being issued in duplicate. If the terms and conditions are acceptable to you, please return the duplicate copy duly signed by you in token of your acceptance to the terms and conditions contained therein.')
      + P('We look forward to your joining our team for a long, successful and pleasant assignment.')
      + P('Thanking you,')
      // R81 — the letterhead wrapper appends the full signature block
      // ("For <COMPANY>" + signature & seal strip + name + title) straight
      // from the company letterhead, exactly as in the attached format; the
      // template body ends at the courtesy close so nothing is duplicated.
      + P('Yours faithfully'),
  },
  appointment_letter: {
    subject: 'Appointment as {{designation}}',
    body: `${P('Dear {{employeeName}},')}${P('We are pleased to appoint you as <strong>{{designation}}</strong> in the {{department}} department of <strong>{{companyName}}</strong> with effect from {{joiningDate}}. Your employee code is {{employeeCode}} and you will be reporting to {{reportingTo}}.')}${P('Your annual cost to company is <strong>{{ctc}}</strong>. You will serve a probation period of {{probationMonths}} months, during which your performance and conduct will be reviewed before confirmation.')}${P('During your employment you will be governed by the company\'s rules, policies and code of conduct as amended from time to time. We wish you a successful and rewarding career with us.')}${SIGNOFF}`,
  },
  employment_confirmation: {
    subject: 'Employment Confirmation and Continuation Letter — {{employeeName}}',
    body: `${P('<strong>EMPLOYMENT CONFIRMATION AND CONTINUATION LETTER</strong><br/>TO WHOMSOEVER IT MAY CONCERN')}${P('This is to certify that <strong>{{employeeName}}</strong>, Employee ID {{employeeCode}}, is employed with <strong>{{companyName}}</strong> as {{designation}} effective from {{effectiveDate}}. Their services from our group company {{groupCompanyName}} for the last {{yearsWithGroup}} are considered as the continuity of services under the same group company {{companyName}}.')}${P('As part of the employment/accommodation arrangement, the company will provide/lease residential accommodation to the above-mentioned employee at the following address:<br/><strong>{{accommodationAddress}}</strong>')}${P('The above address is being provided as the employee\'s residential/correspondence address for official purposes. The accommodation/lease arrangement is effective from {{accommodationEffectiveFrom}} and is valid until {{accommodationValidUntil}}.')}${P('This letter is issued at the request of the employee for the purpose of employment confirmation and address verification official documentation.')}${SIGNOFF}`,
  },
  recommendation_letter: {
    subject: 'Letter of Recommendation — {{employeeName}}',
    body: `${P('To Whom It May Concern,')}${P('This is to state that <strong>{{employeeName}}</strong> worked with <strong>{{companyName}}</strong> as {{designation}} in the {{department}} department during {{employmentPeriod}}.')}${P('During their tenure, we found them sincere, diligent and dependable. {{remarks}} We recommend them without reservation for any suitable assignment.')}${P('Please feel free to write to us for any further verification.')}${SIGNOFF}`,
  },
  experience_letter: {
    subject: 'Experience Certificate — {{employeeName}}',
    body: `${P('To Whom It May Concern,')}${P('This is to certify that <strong>{{employeeName}}</strong> was employed with <strong>{{companyName}}</strong> as {{designation}} in the {{department}} department from the period {{employmentPeriod}}. Their last working day was {{lastWorkingDate}}.')}${P('Their conduct and performance during the employment were satisfactory to good.')}${P('We wish them the very best in their future endeavours.')}${SIGNOFF}`,
  },
  termination_letter: {
    subject: 'Notice of Termination of Employment — {{employeeName}}',
    body: `${P('Dear {{employeeName}},')}${P('This letter is to formally notify you that your employment with <strong>{{companyName}}</strong> as {{designation}} will stand terminated effective {{terminationDate}}. Your last working date will be {{lastWorkingDate}}.')}${P('Reason: {{reason}}.')}${P('Notice period served: {{noticePeriodServed}}. Your final settlement will be processed as per company policy and applicable law. Kindly return all company assets and complete the exit clearance formalities before your last working day.')}${SIGNOFF}`,
  },
  relieving_letter: {
    subject: 'Relieving Letter — {{employeeName}}',
    body: `${P('To Whom It May Concern,')}${P('This is to certify that <strong>{{employeeName}}</strong>, {{designation}} with <strong>{{companyName}}</strong>, resigned on {{resignationDate}} and was duly relieved from the services of the company effective {{lastWorkingDate}}.')}${P('They were relieved after completing all exit formalities, handover of duties and return of company assets.')}${P('We thank them for their contribution and wish them success in their future assignments.')}${SIGNOFF}`,
  },
  full_and_final_settlement: {
    subject: 'Full & Final Settlement — {{employeeName}}',
    body: `${P('Dear {{employeeName}},')}${P('With reference to your separation from <strong>{{companyName}}</strong>, your full and final settlement has been processed as per the details below, effective your last working date of {{lastWorkingDate}}.')}${P('<strong>Earnings:</strong> {{earnings}}')}${P('<strong>Deductions:</strong> {{deductions}}')}${P('<strong>Net settlement payable:</strong> <strong>{{settlementAmount}}</strong>. The amount will be credited to your registered bank account within the standard payment cycle.')}${P('We wish you the very best in your future endeavours.')}${SIGNOFF}`,
  },
  salary_certificate: {
    subject: 'Salary Certificate — {{employeeName}}',
    body: `${P('To Whom It May Concern,')}${P('This is to certify that <strong>{{employeeName}}</strong> is employed with <strong>{{companyName}}</strong> as {{designation}}. Their current monthly salary is <strong>{{monthlySalary}}</strong> and annual cost to company is <strong>{{annualCtc}}</strong>.')}${P('This certificate is issued at the employee\'s request {{purpose}}.')}${SIGNOFF}`,
  },
  noc: {
    subject: 'No Objection Certificate — {{employeeName}}',
    body: `${P('To Whom It May Concern,')}${P('This is to certify that <strong>{{employeeName}}</strong> is employed with <strong>{{companyName}}</strong> as {{designation}}.')}${P('The company has no objection to {{purpose}}. This certificate is issued at the employee\'s request.')}${SIGNOFF}`,
  },
  transfer_letter: {
    subject: 'Transfer Order — {{employeeName}}',
    body: `${P('Dear {{employeeName}},')}${P('You are hereby transferred from {{currentBranch}} to <strong>{{newBranch}}</strong> in the capacity of <strong>{{newDesignation}}</strong> (from your current role of {{currentDesignation}}), effective {{effectiveDate}}.')}${P('All other terms and conditions of your employment remain unchanged. Please report to the new location on or before the effective date.')}${SIGNOFF}`,
  },
  promotion_letter: {
    subject: 'Letter of Promotion — {{employeeName}}',
    body: `${P('Dear {{employeeName}},')}${P('In recognition of your performance and contribution, we are pleased to promote you from {{currentDesignation}} to <strong>{{newDesignation}}</strong> effective {{effectiveDate}}. Your revised annual cost to company will be <strong>{{revisedCtc}}</strong>.')}${P('All other terms and conditions of your employment remain unchanged. We congratulate you and look forward to your continued growth with the company.')}${SIGNOFF}`,
  },
  warning_letter: {
    subject: 'Warning Letter — {{employeeName}}',
    body: `${P('Dear {{employeeName}},')}${P('This letter serves as a formal warning regarding the incident on {{incidentDate}}. Details: {{details}}.')}${P('You are advised to strictly adhere to the company\'s policies and code of conduct going forward. Failure to do so may result in further disciplinary action.')}${SIGNOFF}`,
  },
  custom: {
    subject: '{{subjectLine}}',
    body: `${P('Dear {{recipientName}},')}${P('[Letter body — edit this template or regenerate with AI.]')}${SIGNOFF}`,
  },
};

/* ── Rendering (pure) ───────────────────────────────────────────────── */

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Merge {{placeholders}} in a template body with real data values. */
export function renderTemplate(body: string, data: Record<string, unknown>): string {
  return String(body || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    const v = data[key];
    if (v === undefined || v === null || String(v).trim() === '') return `<span class="lf-blank">________</span>`;
    return escapeHtml(String(v));
  });
}

/** Extract plain-text placeholders declared in a body: {{key}} tokens. */
export function extractMergeFields(body: string): string[] {
  const out = new Set<string>();
  for (const m of String(body || '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) out.add(m[1]);
  return Array.from(out);
}

export interface LetterheadLike {
  companyName?: string | null;
  logoUrl?: string | null;
  headerImageUrl?: string | null;
  addressLines?: string | null;
  contactLines?: string | null;
  footerHtml?: string | null;
  signatureName?: string | null;
  signatureTitle?: string | null;
  signatureImageUrl?: string | null;
  accentColor?: string | null;
}

/**
 * Split the letterhead contact line into individually-rendered lines with an
 * icon each: "www.marqaitech.com · info@marqaitech.com" → website line (globe)
 * + e-mail line (envelope); phone numbers get a phone icon.
 */
function contactLineIcon(line: string): string {
  const l = line.toLowerCase();
  if (l.includes('@')) return 'mail';
  if (/www\.|https?:\/\/|\.(com|in|org|net|io)\b/.test(l)) return 'globe';
  if (/^\+?[\d\s\-/()]{7,}$/.test(line.trim())) return 'phone';
  return '';
}

function contactIconSvg(kind: string, color: string): string {
  const common = 'width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-left:5px;opacity:.85"';
  if (kind === 'mail') return `<svg ${common}><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`;
  if (kind === 'phone') return `<svg ${common}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;
  if (kind === 'globe') return `<svg ${common}><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`;
  return '';
}

/**
 * Wrap rendered body content into a full, print-ready (A4) letter document
 * with the company letterhead. If no letterhead exists, falls back to the
 * company name + a minimal header.
 *
 * R81 — letterhead reworked to match the attached Marq AI Tech letter format
 * (Canva "Green and White Modern Business Letter"):
 *   - Poppins sans typography (both attached reference letters use Poppins)
 *   - logo LEFT and vertically centred against the identity block;
 *     identity block RIGHT-aligned: company name, hairline rule, website /
 *     e-mail lines each with a small icon, address centred under them, and a
 *     hairline closing rule — no full-width rule across the page
 *   - large angled brand ribbons in the four corners (accent + light grey)
 *   - signature block assembled ONCE here: "For <COMPANY>", the uploaded
 *     signature & seal strip, then the signatory name and title. When the
 *     letter body already carries the signatory block (older templates /
 *     custom drafts), the wrapper steps aside so nothing is duplicated.
 * accentColor=null keeps the classic navy single-rule look so existing
 * tenants are unaffected.
 */
export function wrapWithLetterhead(content: string, lh: LetterheadLike | null, fallbackCompanyName: string): string {
  const company = lh?.companyName || fallbackCompanyName || 'Company';
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(lh?.accentColor || '')) ? String(lh!.accentColor) : '';
  const ruleColor = accent || '#16254E';
  const headerImg = lh?.headerImageUrl
    ? `<div class="lh-header-img"><img src="${lh.headerImageUrl}" alt="letterhead"/></div>`
    : '';

  // ── identity block (right side of the header) ──────────────────────────
  const contactLines = String(lh?.contactLines || '')
    .split(/\s*[·|]\s*|\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((line) => `<div class="lh-cline">${escapeHtml(line)}${contactIconSvg(contactLineIcon(line), '#334155')}</div>`)
    .join('');
  const addr = lh?.addressLines
    ? `<div class="lh-addr">${escapeHtml(lh.addressLines)}</div>`
    : '';
  const hasBrandHeader = !!(lh && (lh.logoUrl || lh.contactLines || lh.addressLines));
  const logo = lh?.logoUrl
    ? `<img class="lh-logo" src="${lh.logoUrl}" alt="logo"/>`
    : `<div class="lh-logo-text">${escapeHtml(company)}</div>`;
  const idBlock = (contactLines || addr)
    ? `<div class="lh-id"><div class="lh-company">${escapeHtml(company)}</div>${contactLines ? `<div class="lh-contacts">${contactLines}</div>` : ''}${addr}</div>`
    : `<div class="lh-id"><div class="lh-company">${escapeHtml(company)}</div></div>`;
  const brandHead = hasBrandHeader
    ? `<div class="lh-head">${logo}<div style="flex:1 1 auto"></div>${idBlock}</div>`
    : `<div class="lh-head"><div>${logo}</div>${lh?.addressLines ? `<div style="text-align:right;font-size:11px;color:#475569;white-space:pre-line">${escapeHtml(lh.addressLines)}</div>` : ''}</div>`;

  // ── signature block (assembled once; deduped against the body) ────────
  const sigName = String(lh?.signatureName || '').trim();
  const sigTitle = String(lh?.signatureTitle || '').trim();
  const sigStrip = lh?.signatureImageUrl
    ? `<img class="lh-sigimg" src="${lh.signatureImageUrl}" alt="signature"/>`
    : '';
  // If the body text already carries the signatory name, the template signed
  // itself — the wrapper must not print a second block.
  const bodyPlain = String(content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').toLowerCase();
  const bodyHasSig = !!sigName && bodyPlain.includes(sigName.toLowerCase());
  const sig = !bodyHasSig && (sigName || sigTitle || sigStrip)
    ? `<div class="lh-sign">
        ${sigName ? `<div class="lh-sigfor">For <strong>${escapeHtml(company.toUpperCase())}</strong></div>` : ''}
        ${sigStrip}
        ${sigName ? `<div class="lh-signame"><strong>${escapeHtml(sigName)}</strong></div>` : ''}
        ${sigTitle ? `<div class="lh-sigtitle">${escapeHtml(sigTitle)}</div>` : ''}
      </div>`
    : '';

  const footer = lh?.footerHtml || '';

  // ── corner ribbons (brand accent + light grey underlay, Canva-style) ──
  const corners = accent
    ? `<div class="lh-corner" style="top:0;left:0;width:52mm;height:15mm;background:${accent};clip-path:polygon(0 0,100% 0,58% 100%,0 62%)"></div>
       <div class="lh-corner" style="top:0;left:0;width:52mm;height:15mm;background:#D6DCE5;clip-path:polygon(0 62%,58% 100%,0 100%)"></div>
       <div class="lh-corner" style="top:0;right:0;width:62mm;height:15mm;background:${accent};clip-path:polygon(0 0,100% 0,100% 62%,42% 100%)"></div>
       <div class="lh-corner" style="top:0;right:0;width:62mm;height:15mm;background:#D6DCE5;clip-path:polygon(42% 100%,100% 62%,100% 100%)"></div>
       <div class="lh-corner" style="bottom:0;left:0;width:62mm;height:13mm;background:${accent};clip-path:polygon(0 0,0 100%,58% 100%)"></div>
       <div class="lh-corner" style="bottom:0;left:0;width:62mm;height:13mm;background:#D6DCE5;clip-path:polygon(0 0,58% 100%,100% 100%)"></div>
       <div class="lh-corner" style="bottom:0;right:0;width:52mm;height:13mm;background:${accent};clip-path:polygon(100% 0,100% 100%,42% 100%)"></div>
       <div class="lh-corner" style="bottom:0;right:0;width:52mm;height:13mm;background:#D6DCE5;clip-path:polygon(100% 0,42% 100%,0 100%)"></div>`
    : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${escapeHtml(company)} — Letter</title>
<link rel="preconnect" href="https://fonts.googleapis.com"/><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&amp;display=swap" rel="stylesheet"/>
<style>
  @page { size: A4; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .letter-page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 16mm 16mm 14mm; box-sizing: border-box; font-family: 'Poppins', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color: #1e293b; position: relative; overflow: hidden; }
  .lh-corner { position: absolute; z-index: 0; }
  .lh-head { display: flex; align-items: center; gap: 12px; padding: 6px 0 10px; position: relative; z-index: 1; }
  .lh-logo { height: 82px; max-width: 60mm; object-fit: contain; }
  .lh-logo-text { font-size: 21px; font-weight: 800; letter-spacing: 1px; color: ${ruleColor}; }
  .lh-id { text-align: right; min-width: 96mm; max-width: 128mm; }
  .lh-company { font-size: 22.5px; font-weight: 800; color: ${ruleColor}; line-height: 1.25; letter-spacing: .2px; border-bottom: 1.4px solid #16254E; padding-bottom: 5px; }
  .lh-contacts { padding: 4px 0 1px; }
  .lh-cline { font-size: 11px; font-weight: 600; color: #0f172a; line-height: 1.55; }
  .lh-addr { font-size: 10px; color: #475569; white-space: pre-line; text-align: center; border-top: 1.4px solid #16254E; margin-top: 4px; padding-top: 4px; line-height: 1.5; }
  .lh-rule { border-bottom: 2.5px solid ${ruleColor}; margin-bottom: 14px; position: relative; z-index: 1; }
  .lh-header-img { position: relative; z-index: 1; }
  .lh-header-img img { width: 100%; object-fit: contain; display: block; }
  .lh-body { font-size: 12.5px; line-height: 1.75; position: relative; z-index: 1; }
  .lh-body p { margin: 0 0 11px; }
  .lf-blank { display:inline-block; min-width: 120px; border-bottom: 1px solid #64748b; color: transparent; }
  .lh-sign { margin-top: 40px; position: relative; z-index: 1; font-size: 12.5px; }
  .lh-sigfor { margin-bottom: 6px; }
  .lh-sigimg { height: 64px; max-width: 100mm; max-height: 80px; object-fit: contain; display: block; margin: 2px 0 2px; }
  .lh-signame { line-height: 1.4; }
  .lh-sigtitle { font-size: 11.5px; color: #475569; line-height: 1.5; }
  .lh-foot { position: absolute; bottom: 12mm; left: 16mm; right: 16mm; border-top: 1px solid #cbd5e1; padding-top: 6px; font-size: 10px; color: #64748b; text-align: center; z-index: 1; }
  @media print { .no-print { display: none !important; } body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head>
<body><div class="letter-page">
  ${corners}
  ${headerImg || `${brandHead}${hasBrandHeader ? '' : '<div class="lh-rule"></div>'}`}
  <div class="lh-body">${content}</div>
  ${sig}
  ${footer ? `<div class="lh-foot">${footer}</div>` : ''}
</div></body></html>`;
}

/* ── R82 — CTC structure annexure (payroll CTC-calculator output) ─────
 * The offer letter can carry the full cost-to-company breakup computed by
 * the payroll module's CTC calculator (/api/payroll/ctc-calculator). The
 * breakdown travels in the letter's dataSnapshot (data.ctcBreakdown) and is
 * rendered into a styled annexure both at generation time and at view time,
 * so the printed letter always shows the same structure the calculator
 * produced. Pure + client-safe: no server imports.                        */

export function formatIndianNumber(n: number | string | null | undefined): string {
  const num = Number(String(n ?? '').replace(/[^0-9.\-]/g, ''));
  if (!Number.isFinite(num) || num === 0) return '';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(num));
}

interface CtcBreakdownRow { name: string; annual: number; monthly: number; pctOfCTC?: string; pctOfGross?: string; category?: string; }
interface CtcBreakdownLike {
  currency?: string;
  ctcAnnual?: number;
  ctcMonthly?: number;
  earnings?: Record<string, { annual: number; monthly: number; pctOfCTC?: string }> | CtcBreakdownRow[];
  grossSalary?: { annual: number; monthly: number };
  employerContributions?: Record<string, { annual: number; monthly: number; pctOfCTC?: string }> | CtcBreakdownRow[];
  deductions?: Record<string, { annual: number; monthly: number; pctOfGross?: string }> | CtcBreakdownRow[];
  totalDeductions?: { annual: number; monthly: number };
  netTakeHome?: { annual: number; monthly: number };
}

/** Record-key → readable component label (calculator direct-route keys). */
const CTC_LABELS: Record<string, string> = {
  basic: 'Basic Salary', hra: 'House Rent Allowance (HRA)', specialAllowance: 'Special Allowance',
  lta: 'Leave Travel Allowance', variablePay: 'Variable Pay', medicalAllowance: 'Medical Allowance',
  conveyanceAllowance: 'Conveyance Allowance', baseSalary: 'Base Salary', annualBonus: 'Annual Bonus',
  stockOptions: 'Stock Options / ESPP', employerPF: 'Employer PF (EPF)', gratuity: 'Gratuity Provision',
  employerESI: 'Employer ESI', employeePF: 'Employee PF (EPF)', employeeESI: 'Employee ESI',
  professionalTax: 'Professional Tax', incomeTax: 'TDS / Income Tax (estimated)', federalTax: 'Federal Tax',
  stateTax: 'State Tax', socialSecurity: 'Social Security', medicare: 'Medicare',
  healthInsurance: 'Health Insurance', retirement401k: '401(k) Retirement', otherBenefits: 'Other Benefits',
};

function labelizeCtcKey(key: string): string {
  if (CTC_LABELS[key]) return CTC_LABELS[key];
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

function normalizeCtcRows(v: CtcBreakdownLike['earnings']): CtcBreakdownRow[] {
  if (Array.isArray(v)) return v.filter((r) => r && typeof r.name === 'string' && Number(r.annual) > 0);
  if (v && typeof v === 'object') {
    return Object.entries(v as Record<string, { annual: number; monthly: number; pctOfCTC?: string }>)
      .filter(([, val]) => val && typeof val === 'object' && Number(val.annual) > 0)
      .map(([key, val]) => ({ name: labelizeCtcKey(key), annual: Number(val.annual), monthly: Number(val.monthly) }));
  }
  return [];
}

/**
 * Build the "Annexure — Compensation Structure" HTML block from a CTC
 * calculator result. Inline-styled so it renders identically inside the
 * letterhead wrapper (.lh-body) and in emails. Returns '' for empty input.
 */
export function buildCtcAnnexureHtml(breakdown: unknown): string {
  const b = (breakdown && typeof breakdown === 'object' ? breakdown : {}) as CtcBreakdownLike;
  const earnings = normalizeCtcRows(b.earnings);
  const employer = normalizeCtcRows(b.employerContributions);
  const deductions = normalizeCtcRows(b.deductions);
  const gross = b.grossSalary || {
    annual: earnings.reduce((s, r) => s + Number(r.annual || 0), 0),
    monthly: Math.round(earnings.reduce((s, r) => s + Number(r.annual || 0), 0) / 12),
  };
  const totalDed = b.totalDeductions || {
    annual: deductions.reduce((s, r) => s + Number(r.annual || 0), 0),
    monthly: Math.round(deductions.reduce((s, r) => s + Number(r.annual || 0), 0) / 12),
  };
  const net = b.netTakeHome || { annual: gross.annual - totalDed.annual, monthly: Math.round((gross.annual - totalDed.annual) / 12) };
  const totalCtc = { annual: Number(b.ctcAnnual || 0) || (gross.annual + employer.reduce((s, r) => s + Number(r.annual || 0), 0)), monthly: Number(b.ctcMonthly || 0) || Math.round((Number(b.ctcAnnual || 0) || (gross.annual + employer.reduce((s, r) => s + Number(r.annual || 0), 0))) / 12) };
  if (!earnings.length && !gross.annual && !totalCtc.annual) return '';

  const cur = b.currency || 'INR';
  const fmt = (n: number) => (cur === 'INR' ? formatIndianNumber(n) : new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0)));
  const th = 'padding:7px 10px;background:#16254E;color:#ffffff;font-weight:600;font-size:10.5px;letter-spacing:.4px;text-align:left;border:1px solid #16254E';
  const tdL = 'padding:6px 10px;border:1px solid #dbe2ea;font-size:11px;color:#1e293b';
  const tdR = `${tdL}text-align:right;font-variant-numeric:tabular-nums`;
  const secRow = (label: string) => `<tr><td colspan="3" style="padding:5px 10px;background:#eef2f7;border:1px solid #dbe2ea;font-size:10px;font-weight:700;letter-spacing:.8px;color:#16254E">${label}</td></tr>`;
  const row = (r: CtcBreakdownRow) => `<tr><td style="${tdL}">${escapeHtml(r.name)}</td><td style="${tdR}">${fmt(r.annual)}</td><td style="${tdR}">${fmt(r.monthly)}</td></tr>`;
  const totalRow = (label: string, annual: number, monthly: number, strong = false) =>
    `<tr><td style="${tdL}${strong ? ';font-weight:700;background:#f6f8fb' : ';font-weight:600'}">${label}</td><td style="${tdR}${strong ? ';font-weight:700;background:#f6f8fb' : ';font-weight:600'}">${fmt(annual)}</td><td style="${tdR}${strong ? ';font-weight:700;background:#f6f8fb' : ';font-weight:600'}">${fmt(monthly)}</td></tr>`;

  const rows: string[] = [];
  if (earnings.length) {
    rows.push(secRow('A — EARNINGS (PER ANNUM)'));
    rows.push(...earnings.map(row));
  }
  rows.push(totalRow('Gross Salary (A)', gross.annual, gross.monthly));
  if (employer.length) {
    rows.push(secRow('B — EMPLOYER CONTRIBUTIONS (PAID BY THE COMPANY)'));
    rows.push(...employer.map(row));
  }
  if (deductions.length) {
    rows.push(secRow('C — DEDUCTIONS (EMPLOYEE SHARE)'));
    rows.push(...deductions.map(row));
  }
  if (deductions.length) rows.push(totalRow('Total Deductions (C)', totalDed.annual, totalDed.monthly));
  rows.push(totalRow('Net Take-Home (A − C)', net.annual, net.monthly));
  rows.push(totalRow('TOTAL COST TO COMPANY (A + B)', totalCtc.annual, totalCtc.monthly, true));

  return `<div class="ctc-annexure" style="margin-top:30px">
  <div style="border:1.6px solid #16254E;border-left:5px solid #16254E;padding:8px 14px;margin-bottom:12px">
    <div style="font-size:13px;font-weight:700;color:#16254E;letter-spacing:.5px">ANNEXURE — COMPENSATION STRUCTURE</div>
    <div style="font-size:10px;color:#475569;margin-top:2px">Annual Cost-to-Company breakup as computed by the Company's payroll CTC structure${cur !== 'INR' ? ` (all amounts in ${cur})` : ' (all amounts in INR)'}</div>
  </div>
  <table style="width:100%;border-collapse:collapse;font-family:inherit">
    <thead><tr><th style="${th}">COMPONENT</th><th style="${th}text-align:right">ANNUAL (${cur})</th><th style="${th}text-align:right">MONTHLY (${cur})</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table>
  <p style="font-size:9.5px;color:#64748b;margin-top:8px;line-height:1.6">Note: The above structure is indicative of the annual cost to the Company. Statutory deductions (PF / ESI / Professional Tax / TDS) are applied as per prevailing regulations and the employee's declarations at the time of joining. The structure may be reviewed periodically at the Company's discretion.</p>
</div>`;
}
