'use client';

/**
 * Offer Letters — the Offer Management × HR Letters hub (2026-12 user brief).
 *
 * Modern 2026 redesign + 3D illustration accents (2-3 small images per tab,
 * generated in the same green/white HR style as the user's mock panels):
 *   /images/offers/hero-offer.png · dash-charts · dash-envelope · cand-ready
 *   cand-people · gen-doc · gen-ctc · sent-plane · tpl-files · lh-branding
 *
 * Flow (unchanged):
 *   01 Offer Dashboard — KPIs, the 3-step process guide, setup health checks.
 *   02 Candidates Ready for Offer — HR picks a candidate → "Generate offer".
 *   03 Generate Offer Letter — every field auto-fetches from the candidate
 *      (department auto-fills and stays a dropdown), optional payroll CTC
 *      annexure, prints on the company letterhead via /api/hr-letters/letters.
 *   04 Sent Offers — view / send / delete every generated offer letter.
 *   05 Templates & Letterhead — the one setup tab both steps rely on.
 *
 * 2026-12 polish: raw {{merge_tokens}} never leak into the UI — generator
 * inputs show friendly hints and template/AI previews render friendly merge
 * chips instead of code-like {{candidateLocation}} tokens.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { ProcessSteps } from '@/components/hrms/process-steps';
import {
  FiAlertCircle, FiArrowLeft, FiArrowRight, FiBriefcase, FiCheckCircle, FiClock,
  FiDollarSign, FiEdit2, FiEye, FiFileText, FiGrid, FiImage, FiMail, FiMapPin,
  FiPlus, FiSend, FiTrash2, FiUsers, FiX, FiZap,
} from 'react-icons/fi';
import { getAuthHeaders } from '@/lib/token-storage';
import {
  letterTypeMeta, extractMergeFields, wrapWithLetterhead, formatIndianNumber,
} from '@/lib/hr-letters-catalog';
import { LetterPreviewModal } from '@/components/hrms/letter-generator';
import { LetterSendDialog, SendDialogLetter } from '@/components/hrms/letter-send-dialog';
import { useCompanyContextStore } from '@/store/companyContextStore';
import { BackButton } from '@/components/hrms/BackButton';

// ───────────────────────────── types ─────────────────────────────

interface TemplateRow { id: string; name: string; type: string; subject: string; body: string; mergeFields: string; moduleMappings: string; aiGenerated: boolean; useLetterhead: boolean; status: string; sourceType: string; }
interface LetterRow { id: string; type: string; title: string; recipientName: string | null; recipientEmail?: string | null; sourceModule: string | null; sourceId?: string | null; status: string; createdAt: string; }
interface LetterheadRow { companyName: string | null; logoUrl: string | null; headerImageUrl: string | null; addressLines: string | null; contactLines?: string | null; footerHtml: string | null; signatureName: string | null; signatureTitle: string | null; signatureImageUrl?: string | null; accentColor?: string | null; isActive?: boolean; }
interface CandidateOption { applicationId: string; candidateName: string; candidateEmail: string; status: string; expectedSalary: string | null; jobTitle: string; department: string; location: string; jobSalary: string | null; }
interface ViewingLetter { id: string; title: string; content: string; recipientName?: string | null; recipientEmail?: string | null; }

const READY_FOR_OFFER = ['shortlisted', 'interview', 'interview_completed'];

// Tabs follow the offer process exactly (2026-12 user brief):
//   Dashboard → pick a candidate → generate the letter → send the offer.
//   Templates & Letterhead is the one setup tab both steps rely on.
const TABS = [
  { key: 'dashboard', label: 'Offer Dashboard', icon: <FiGrid className="w-4 h-4" /> },
  { key: 'candidates', label: 'Candidates Ready for Offer', icon: <FiUsers className="w-4 h-4" /> },
  { key: 'generate', label: 'Generate Offer Letter', icon: <FiFileText className="w-4 h-4" /> },
  { key: 'offers', label: 'Sent Offers', icon: <FiSend className="w-4 h-4" /> },
  { key: 'setup', label: 'Templates & Letterhead', icon: <FiEdit2 className="w-4 h-4" /> },
] as const;

type TabKey = typeof TABS[number]['key'];

// ───────────────────── reference ui pieces (JobsToPostFlow CSS, modernised) ─────────────────────

function Chip({ tone, children }: { tone: 'indigo' | 'ok' | 'warn' | 'bad' | 'neutral'; children: React.ReactNode }) {
  const cls = {
    indigo: 'bg-green-50 text-green-700 border-green-200',
    ok: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warn: 'bg-amber-50 text-amber-800 border-amber-200',
    bad: 'bg-rose-50 text-rose-700 border-rose-200',
    neutral: 'bg-slate-100 text-slate-600 border-slate-200',
  }[tone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${cls}`}>{children}</span>;
}

function Btn({ tone = 'primary', sm, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'line' | 'ghost' | 'bright'; sm?: boolean }) {
  const base = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition';
  const sizes = sm ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs';
  const tones = {
    primary: 'bg-gradient-to-r from-green-600 to-emerald-500 text-white shadow-md shadow-green-500/25 hover:from-green-700 hover:to-emerald-600 disabled:opacity-50',
    line: 'border border-slate-300 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50 disabled:opacity-50',
    ghost: 'border border-slate-200 bg-transparent text-slate-600 hover:bg-slate-50',
    bright: 'bg-white text-green-800 shadow-md hover:bg-emerald-50',
  }[tone];
  return <button {...rest} className={`${base} ${sizes} ${tones} ${rest.className || ''}`}>{children}</button>;
}

function MicroLabel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <label className={`mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-slate-400 ${className}`}>{children}</label>;
}

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <MicroLabel>{label}</MicroLabel>
      {children}
    </div>
  );
}

const inputCls = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 transition focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/10';

function statusTone(status: string): 'indigo' | 'ok' | 'warn' | 'neutral' {
  if (status === 'interview_completed') return 'ok';
  if (status === 'interview') return 'indigo';
  if (status === 'shortlisted') return 'warn';
  return 'neutral';
}

// ───────────────────── 3D illustration accents (2026-12 brief) ─────────────────────

function Illus({ src, className = '', alt = '' }: { src: string; className?: string; alt?: string }) {
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      className={`pointer-events-none select-none object-contain ${className}`}
    />
  );
}

const AVATAR_GRADIENTS = [
  'from-emerald-500 to-teal-600',
  'from-green-500 to-emerald-600',
  'from-teal-500 to-green-600',
  'from-lime-500 to-emerald-600',
  'from-emerald-600 to-cyan-600',
];

function Avatar({ name, className = '' }: { name: string | null | undefined; className?: string }) {
  const clean = String(name || '').trim();
  const initials = clean.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?';
  const grad = AVATAR_GRADIENTS[clean.length % AVATAR_GRADIENTS.length];
  return (
    <div className={`flex flex-none items-center justify-center rounded-full bg-gradient-to-br font-bold text-white shadow-md ${grad} ${className}`}>
      {initials}
    </div>
  );
}

function IconTile({ icon, tone = 'green', className = '' }: { icon: React.ReactNode; tone?: 'green' | 'emerald' | 'amber' | 'slate' | 'teal'; className?: string }) {
  const tones = {
    green: 'from-green-500 to-emerald-600 shadow-green-500/30',
    emerald: 'from-emerald-500 to-teal-600 shadow-emerald-500/30',
    amber: 'from-amber-400 to-orange-500 shadow-amber-400/30',
    slate: 'from-slate-400 to-slate-600 shadow-slate-400/30',
    teal: 'from-teal-400 to-cyan-600 shadow-teal-400/30',
  }[tone];
  return <span className={`flex flex-none items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md ${tones} ${className}`}>{icon}</span>;
}

// ───────────────────── merge-token polish (no raw {{tokens}} in the UI) ─────────────────────

/** "candidateLocation" → "Candidate Location" */
const friendlyKey = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Plain-text preview of a template body where {{merge_tokens}} render as
 * friendly green chips ("Candidate Location") instead of code-like
 * {{candidateLocation}} — 2026-12 user brief: raw tokens look odd.
 */
function MergeChippedText({ body, max = 180, className = '' }: { body: string; max?: number; className?: string }) {
  const plain = String(body || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const clipped = plain.length > max ? `${plain.slice(0, max)}…` : plain;
  const parts = clipped.split(/(\{\{\s*[a-zA-Z0-9_]+\s*\}\})/g);
  return (
    <p className={className}>
      {parts.map((p, i) => {
        const m = /^\{\{\s*([a-zA-Z0-9_]+)\s*\}\}$/.exec(p);
        if (m) {
          return (
            <span key={i} className="mx-0.5 inline-flex items-center whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-px text-[10px] font-bold text-emerald-700">
              {friendlyKey(m[1])}
            </span>
          );
        }
        return <React.Fragment key={i}>{p}</React.Fragment>;
      })}
    </p>
  );
}

/** Friendly input hints — the generator never shows {{candidateLocation}}-style placeholders. */
const FIELD_HINTS: Record<string, string> = {
  candidateName: 'e.g. Sarah Chen',
  jobTitle: 'e.g. Software Engineer',
  department: 'e.g. Engineering',
  postingLocation: 'e.g. Bengaluru, Karnataka',
  candidateLocation: 'e.g. Bengaluru, Karnataka',
  candidateEmail: 'e.g. sarah@email.com',
  ctc: 'e.g. ₹6,00,000 per annum',
  probationMonths: 'e.g. 6',
  signatoryName: 'e.g. Priya Sharma',
  signatoryTitle: 'e.g. Head of HR',
  companyName: 'e.g. Marq AI Tech Pvt Ltd',
  designation: 'e.g. Senior Software Engineer',
};
const fieldHint = (key: string) => FIELD_HINTS[key] || `Enter ${friendlyKey(key).toLowerCase()}`;

// ───────────────────────────── main page ─────────────────────────────

export default function OfferLettersPage() {
  const selectedCompanyId = useCompanyContextStore((s) => s.selectedCompanyId);
  const companyQuery = selectedCompanyId ? `companyId=${encodeURIComponent(selectedCompanyId)}` : '';
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [setupSub, setSetupSub] = useState<'templates' | 'letterhead'>('templates');
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [letters, setLetters] = useState<LetterRow[]>([]);
  const [letterhead, setLetterhead] = useState<LetterheadRow | null>(null);
  const [companyName, setCompanyName] = useState<string>('');
  const [candidates, setCandidates] = useState<CandidateOption[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [prefillAppId, setPrefillAppId] = useState<string | null>(null);
  const [viewing, setViewing] = useState<ViewingLetter | null>(null);
  const [sending, setSending] = useState<SendDialogLetter | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [t, l, h] = await Promise.all([
        fetch(`/api/hr-letters/templates${companyQuery ? `?${companyQuery}` : ''}`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
        fetch(`/api/hr-letters/letters?type=offer_letter${companyQuery ? `&${companyQuery}` : ''}`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
        fetch(`/api/hr-letters/letterhead${companyQuery ? `?${companyQuery}` : ''}`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
      ]);
      setTemplates(Array.isArray(t?.templates) ? t.templates : []);
      setLetters(Array.isArray(l?.letters) ? l.letters : []);
      setLetterhead(h?.letterhead || null);
      setCompanyName(h?.companyName || '');
    } finally {
      setLoading(false);
    }
  }, [companyQuery]);

  // Candidates ready for offer — from the Recruitment ATS (same source the
  // HR Letters module uses), filtered to the pre-offer stages.
  useEffect(() => {
    let alive = true;
    fetch('/api/recruitment?limit=100', { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((rec) => {
        if (!alive) return;
        const opts: CandidateOption[] = [];
        for (const j of rec?.jobPostings || []) {
          for (const a of j.applications || []) {
            opts.push({
              applicationId: a.id, candidateName: a.candidateName || 'Unnamed candidate', candidateEmail: a.candidateEmail || '',
              status: a.status || '', expectedSalary: a.expectedSalary || null,
              jobTitle: j.title || j.position || '', department: j.department?.name || '', location: j.location || '', jobSalary: j.salary || null,
            });
          }
        }
        setCandidates(opts);
      })
      .catch(() => setCandidates([]));
    return () => { alive = false; };
  }, []);

  // Company departments feed the auto-filled Department dropdown in the
  // generator — the candidate's own department stays pre-selected (2026-12
  // user brief: "department should autofetch but keep dropdown").
  useEffect(() => {
    let alive = true;
    fetch(`/api/departments${companyQuery ? `?${companyQuery}` : ''}`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        const names = (Array.isArray(d?.data) ? d.data : []).map((x: { name?: string }) => x?.name).filter(Boolean);
        setDepartments(Array.from(new Set(names as string[])));
      })
      .catch(() => { if (alive) setDepartments([]); });
    return () => { alive = false; };
  }, [companyQuery]);

  useEffect(() => { reload(); }, [reload]);

  const offerTemplates = useMemo(() => templates.filter((t) => t.type === 'offer_letter'), [templates]);
  const readyCandidates = useMemo(() => candidates.filter((c) => READY_FOR_OFFER.includes(c.status)), [candidates]);
  const letterBySource = useMemo(() => {
    const map = new Map<string, LetterRow>();
    for (const l of letters) if (l.sourceId) map.set(l.sourceId, l);
    return map;
  }, [letters]);

  const openLetter = async (id: string) => {
    const r = await fetch(`/api/hr-letters/letters/${id}${companyQuery ? `?${companyQuery}` : ''}`, { headers: getAuthHeaders() }).then((x) => x.json()).catch(() => null);
    if (r?.letter) {
      setViewing({ id, title: r.letter.title, content: r.letter.content, recipientName: r.letter.recipientName || null, recipientEmail: r.letter.recipientEmail || null });
    } else {
      toast.error('Letter not found');
    }
  };

  const handleGenerated = (letter: { id: string; title: string; content: string; recipientName?: string | null; recipientEmail?: string | null }) => {
    setViewing({ id: letter.id, title: letter.title, content: letter.content, recipientName: letter.recipientName || null, recipientEmail: letter.recipientEmail || null });
    setPrefillAppId(null);
    setTab('offers');
    reload();
  };

  const continueToGenerate = (applicationId: string) => {
    setPrefillAppId(applicationId);
    setTab('generate');
  };

  const sentCount = letters.filter((l) => l.status === 'sent').length;
  const tabBadge: Partial<Record<TabKey, number>> = {
    candidates: readyCandidates.length,
    offers: letters.length,
    setup: offerTemplates.length,
  };

  return (
    <div className="space-y-5">
      <BackButton fallbackHref="/offers" />

      {/* Hero — modern emerald gradient + 3D illustration accent */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-800 via-green-700 to-teal-600 px-6 py-5 text-white shadow-lg shadow-emerald-700/25">
        <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 -left-10 h-44 w-44 rounded-full bg-emerald-300/20 blur-2xl" />
        <div className="relative flex items-center gap-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-50"><FiZap className="h-3 w-3" />Offer Management</span>
              <span className="hidden rounded-full bg-emerald-400/25 px-2.5 py-1 text-[10px] font-bold text-emerald-100 sm:inline">candidate → offer letter → sent</span>
            </div>
            <h1 className="mt-2 text-xl font-bold tracking-tight sm:text-2xl">Offer Letters — pick, fill, send.</h1>
            <p className="mt-1 max-w-2xl text-xs font-medium leading-relaxed text-emerald-50/90">
              Pick a candidate who is ready → their details auto-fill (role, department, location, CTC) → the letter prints on the company letterhead → send it by email in one click.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <span className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-3 py-1.5 backdrop-blur-sm"><FiUsers className="h-3.5 w-3.5 text-emerald-200" /><b className="text-sm font-extrabold">{readyCandidates.length}</b><span className="font-medium text-emerald-50/90">ready for offer</span></span>
              <span className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-3 py-1.5 backdrop-blur-sm"><FiFileText className="h-3.5 w-3.5 text-emerald-200" /><b className="text-sm font-extrabold">{offerTemplates.length}</b><span className="font-medium text-emerald-50/90">offer templates</span></span>
              <span className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-3 py-1.5 backdrop-blur-sm"><FiSend className="h-3.5 w-3.5 text-emerald-200" /><b className="text-sm font-extrabold">{sentCount}</b><span className="font-medium text-emerald-50/90">offers sent</span></span>
            </div>
            <div className="mt-4">
              <Btn tone="bright" onClick={() => setTab('candidates')}>Start — pick a candidate<FiArrowRight className="h-3.5 w-3.5" /></Btn>
            </div>
          </div>
          <Illus src="/images/offers/of-hero-human.png" alt="HR manager handing an offer letter to a happy candidate" className="hidden h-44 w-44 flex-none rounded-2xl object-cover drop-shadow-2xl lg:block" />
        </div>
      </div>

      {/* Offer lifecycle — Step 1..5 with 3D human art (2026-12 brief) */}
      <ProcessSteps
        label="Offer flow — 5 steps"
        steps={[
          { title: 'Pick candidate', desc: 'Choose someone ready for offer from the pipeline', img: '/images/offers/of-step1-pick.png' },
          { title: 'Pick template', desc: 'The letter prints on the company letterhead', img: '/images/offers/of-step2-template.png' },
          { title: 'CTC & terms', desc: 'Salary, joining date and terms auto-fill', img: '/images/offers/of-step3-ctc.png' },
          { title: 'Approval', desc: 'The offer routes for approval before sending', img: '/images/offers/of-step4-approve.png' },
          { title: 'Send & track', desc: 'Email to the candidate — track accept / reject', img: '/images/offers/of-step5-send.png' },
        ]}
      />

      {/* Tab bar — modern segmented pills with live count badges */}
      <div className="thb-card p-1.5">
        <div className="flex flex-wrap gap-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 ${
                tab === t.key
                  ? 'bg-gradient-to-r from-green-600 to-emerald-500 text-white shadow-md shadow-green-500/25'
                  : 'text-thb-text-secondary hover:bg-slate-100 hover:text-thb-text-primary'
              }`}
            >
              {t.icon}
              {t.label}
              {tabBadge[t.key] !== undefined && (
                <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${tab === t.key ? 'bg-white/25 text-white' : 'bg-slate-200 text-slate-600'}`}>{tabBadge[t.key]}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <Illus src="/images/offers/gen-doc.png" className="mx-auto h-24 w-24 animate-pulse" />
          <p className="mt-2 text-sm font-semibold text-slate-700">Loading offer letters…</p>
          <p className="mt-1 text-xs text-slate-400">Templates, letters and the company letterhead.</p>
        </div>
      ) : (
        <>
          {tab === 'dashboard' && (
            <DashboardTab
              readyCount={readyCandidates.length}
              pipelineCount={candidates.length}
              templatesCount={offerTemplates.length}
              letters={letters}
              letterhead={letterhead}
              onGoCandidates={() => setTab('candidates')}
              onGoGenerate={() => { setPrefillAppId(null); setTab('generate'); }}
              onGoOffers={() => setTab('offers')}
              onGoSetup={(sub) => { setSetupSub(sub); setTab('setup'); }}
              onViewLetter={openLetter}
            />
          )}
          {tab === 'candidates' && (
            <CandidatesTab
              candidates={candidates}
              letterBySource={letterBySource}
              onContinue={continueToGenerate}
              onViewLetter={openLetter}
            />
          )}
          {tab === 'generate' && (
            <GenerateTab
              candidates={readyCandidates.length ? readyCandidates : candidates}
              departments={departments}
              prefillAppId={prefillAppId}
              templates={offerTemplates}
              companyQuery={companyQuery}
              onBack={() => { setPrefillAppId(null); setTab('candidates'); }}
              onGenerated={handleGenerated}
              onCreateTemplate={() => { setSetupSub('templates'); setTab('setup'); }}
            />
          )}
          {tab === 'offers' && (
            <LettersTab letters={letters} onGenerateNew={() => { setPrefillAppId(null); setTab('candidates'); }} onView={openLetter} onSend={setSending} reload={reload} />
          )}
          {tab === 'setup' && (
            <SetupTab sub={setupSub} setSub={setSetupSub}>
              {setupSub === 'templates'
                ? <OfferTemplatesTab templates={offerTemplates} allTemplates={templates.length} reload={reload} companyQuery={companyQuery} />
                : <LetterheadTab letterhead={letterhead} companyName={companyName} reload={reload} companyQuery={companyQuery} />}
            </SetupTab>
          )}
        </>
      )}

      {viewing && (
        <LetterPreviewModal
          letter={viewing}
          onClose={() => setViewing(null)}
          onSend={() => { setSending({ id: viewing.id, title: viewing.title, recipientName: viewing.recipientName, recipientEmail: viewing.recipientEmail, type: 'offer_letter' }); }}
        />
      )}
      {sending && (
        <LetterSendDialog
          letter={sending}
          onClose={() => setSending(null)}
          onSent={() => { reload(); setViewing(null); }}
        />
      )}
    </div>
  );
}

// ───────────────────── tab 01 · offer dashboard ─────────────────────

function StatCard({ label, value, hint, tone = 'slate', icon, onClick }: { label: string; value: number | string; hint?: string; tone?: 'slate' | 'green' | 'amber' | 'emerald'; icon?: React.ReactNode; onClick?: () => void }) {
  const tones = {
    slate: { card: 'border-slate-200 bg-white hover:border-slate-300', tile: 'from-slate-400 to-slate-600 shadow-slate-400/30' },
    green: { card: 'border-green-200 bg-gradient-to-br from-green-50/80 to-white hover:border-green-300', tile: 'from-green-500 to-emerald-600 shadow-green-500/30' },
    amber: { card: 'border-amber-200 bg-gradient-to-br from-amber-50/80 to-white hover:border-amber-300', tile: 'from-amber-400 to-orange-500 shadow-amber-400/30' },
    emerald: { card: 'border-emerald-200 bg-gradient-to-br from-emerald-50/80 to-white hover:border-emerald-300', tile: 'from-emerald-500 to-teal-600 shadow-emerald-500/30' },
  }[tone];
  return (
    <button type="button" onClick={onClick} className={`group rounded-2xl border p-4 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${tones.card} ${onClick ? 'cursor-pointer' : 'cursor-default'}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
        {icon && <IconTile icon={icon} className={`h-8 w-8 text-sm group-hover:scale-105 ${tones.tile}`} />}
      </div>
      <p className="mt-1.5 text-3xl font-extrabold tracking-tight text-slate-900">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] font-medium text-slate-500">{hint}</p>}
    </button>
  );
}

function DashboardTab({ readyCount, pipelineCount, templatesCount, letters, letterhead, onGoCandidates, onGoGenerate, onGoOffers, onGoSetup, onViewLetter }: {
  readyCount: number;
  pipelineCount: number;
  templatesCount: number;
  letters: LetterRow[];
  letterhead: LetterheadRow | null;
  onGoCandidates: () => void;
  onGoGenerate: () => void;
  onGoOffers: () => void;
  onGoSetup: (sub: 'templates' | 'letterhead') => void;
  onViewLetter: (id: string) => void;
}) {
  const sent = letters.filter((l) => l.status === 'sent').length;
  const pending = letters.length - sent;
  const recent = letters.slice(0, 5);
  const steps = [
    { n: 1, img: '/images/offers/of-step1-pick.png', title: 'Pick a candidate ready for offer', desc: `${readyCount} candidate${readyCount === 1 ? '' : 's'} at a pre-offer stage right now${pipelineCount > readyCount ? ` · ${pipelineCount - readyCount} more in the pipeline` : ''}.`, cta: 'Candidates list', action: onGoCandidates },
    { n: 2, img: '/images/offers/of-step2-template.png', title: 'Generate the offer letter', desc: 'Details auto-fill from the candidate (name, role, department, CTC…), print on the company letterhead, optional payroll CTC annexure.', cta: 'Generator', action: onGoGenerate },
    { n: 3, img: '/images/offers/of-step5-send.png', title: 'Send the offer to the candidate', desc: 'Preview → send by email — the mail also carries the candidate-portal login and the one-click accept link.', cta: 'Sent offers', action: onGoOffers },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Ready for offer" value={readyCount} hint={pipelineCount > readyCount ? `${pipelineCount} total in pipeline` : 'from Recruitment'} tone="green" icon={<FiUsers className="h-4 w-4" />} onClick={onGoCandidates} />
        <StatCard label="Offer letters generated" value={letters.length} hint={`${pending} awaiting send`} icon={<FiFileText className="h-4 w-4" />} onClick={onGoOffers} />
        <StatCard label="Offers sent" value={sent} hint="emailed to candidates" tone="emerald" icon={<FiSend className="h-4 w-4" />} onClick={onGoOffers} />
        <StatCard label="Offer templates" value={templatesCount} hint={templatesCount ? 'ready to use' : 'create the first one'} tone={templatesCount ? 'slate' : 'amber'} icon={<FiEdit2 className="h-4 w-4" />} onClick={() => onGoSetup('templates')} />
      </div>

      {/* Process — exactly the 3 steps HR follows, each with a 3D accent */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">The offer process <span className="font-semibold text-slate-400">· three steps, in order</span></h2>
          <Illus src="/images/offers/of-accepted.png" alt="successful offer process" className="hidden h-16 w-16 flex-none rounded-xl object-cover md:block" />
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          {steps.map((s) => (
            <div key={s.n} className="group relative overflow-hidden rounded-2xl border border-slate-100 bg-gradient-to-br from-slate-50/80 to-white p-3.5 transition-all duration-200 hover:border-emerald-200 hover:shadow-md">
              <Illus src={s.img} alt="" className="absolute -right-2 -top-2 h-20 w-20 opacity-90 transition-transform duration-200 group-hover:scale-105" />
              <div className="flex items-center gap-2 pr-16">
                <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-gradient-to-br from-green-600 to-emerald-500 text-xs font-bold text-white shadow-md shadow-green-500/25">{s.n}</span>
                <b className="text-xs font-bold text-slate-900">{s.title}</b>
              </div>
              <p className="mt-1.5 pr-14 text-[11px] leading-relaxed text-slate-500">{s.desc}</p>
              <button onClick={s.action} className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-green-700 transition hover:gap-1.5 hover:text-green-800">{s.cta}<FiArrowRight className="h-3 w-3" /></button>
            </div>
          ))}
        </div>
      </div>

      {/* Setup health — template + letterhead the process depends on */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className={`flex items-center justify-between rounded-2xl border p-4 shadow-sm transition hover:shadow-md ${templatesCount ? 'border-emerald-200 bg-gradient-to-br from-emerald-50/70 to-white' : 'border-amber-200 bg-gradient-to-br from-amber-50/70 to-white'}`}>
          <div className="flex min-w-0 items-center gap-3">
            <IconTile tone={templatesCount ? 'emerald' : 'amber'} icon={templatesCount ? <FiCheckCircle className="h-4 w-4" /> : <FiAlertCircle className="h-4 w-4" />} className="h-10 w-10" />
            <div className="min-w-0">
              <b className="block text-xs font-bold text-slate-900">Offer template</b>
              <span className="block text-[11px] leading-snug text-slate-500">{templatesCount ? `${templatesCount} template${templatesCount === 1 ? '' : 's'} available — the generator picks them up` : 'No offer template yet — the built-in standard offer is used until you create one'}</span>
            </div>
          </div>
          <Btn tone="line" sm onClick={() => onGoSetup('templates')}><FiEdit2 className="h-3.5 w-3.5" />{templatesCount ? 'Manage' : 'Create'}</Btn>
        </div>
        <div className={`flex items-center justify-between rounded-2xl border p-4 shadow-sm transition hover:shadow-md ${letterhead ? 'border-emerald-200 bg-gradient-to-br from-emerald-50/70 to-white' : 'border-amber-200 bg-gradient-to-br from-amber-50/70 to-white'}`}>
          <div className="flex min-w-0 items-center gap-3">
            <IconTile tone={letterhead ? 'emerald' : 'amber'} icon={letterhead ? <FiCheckCircle className="h-4 w-4" /> : <FiAlertCircle className="h-4 w-4" />} className="h-10 w-10" />
            <div className="min-w-0">
              <b className="block text-xs font-bold text-slate-900">Company letterhead</b>
              <span className="block truncate text-[11px] leading-snug text-slate-500">{letterhead ? `Configured for ${letterhead.companyName || 'your company'} — every letter prints on it` : 'Not configured yet — letters still generate, but without the letterhead'}</span>
            </div>
          </div>
          <Btn tone="line" sm onClick={() => onGoSetup('letterhead')}><FiImage className="h-3.5 w-3.5" />{letterhead ? 'Edit' : 'Set up'}</Btn>
        </div>
      </div>

      {/* Recent offers */}
      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-xs font-bold text-slate-900"><IconTile tone="teal" icon={<FiClock className="h-3.5 w-3.5" />} className="h-6 w-6 text-[10px]" />Recent offer letters</h3>
          {letters.length > 0 && <button onClick={onGoOffers} className="text-[11px] font-bold text-green-700 hover:text-green-800">View all ({letters.length})</button>}
        </div>
        {recent.length === 0 ? (
          <div className="py-4 text-center">
            <Illus src="/images/offers/dash-envelope.png" alt="no offers yet" className="mx-auto h-20 w-20 opacity-80" />
            <p className="mt-1 text-xs text-slate-400">Nothing generated yet — start with step 1 above and the candidate&apos;s offer letter lands here.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {recent.map((l) => (
              <li key={l.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={l.recipientName} className="h-8 w-8 text-[11px]" />
                <div className="min-w-0 flex-1">
                  <b className="block truncate text-xs font-semibold text-slate-900">{l.title}</b>
                  <span className="text-[11px] text-slate-400">{l.recipientName || '—'}{l.recipientEmail ? ` · ${l.recipientEmail}` : ''} · {new Date(l.createdAt).toLocaleDateString()}</span>
                </div>
                <div className="flex flex-none items-center gap-2">
                  {l.status === 'sent' ? <Chip tone="ok">sent</Chip> : <Chip tone="warn">awaiting send</Chip>}
                  <Btn tone="ghost" sm onClick={() => onViewLetter(l.id)}><FiEye className="h-3.5 w-3.5" />View</Btn>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ───────────────────── tab 02 · candidates ready for offer ─────────────────────

function CandidatesTab({ candidates, letterBySource, onContinue, onViewLetter }: {
  candidates: CandidateOption[];
  letterBySource: Map<string, LetterRow>;
  onContinue: (applicationId: string) => void;
  onViewLetter: (letterId: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'ready' | 'pipeline'>('all');
  const ready = useMemo(() => candidates.filter((c) => READY_FOR_OFFER.includes(c.status)), [candidates]);
  const rest = useMemo(() => candidates.filter((c) => !READY_FOR_OFFER.includes(c.status)), [candidates]);
  const showRest = filter !== 'ready';
  const showReady = filter !== 'pipeline';
  const card = (c: CandidateOption) => {
    const existing = letterBySource.get(c.applicationId);
    const isReady = READY_FOR_OFFER.includes(c.status);
    return (
      <article key={c.applicationId} className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-all duration-200 hover:border-emerald-200 hover:shadow-md">
        <div className="flex items-start gap-3">
          <Avatar name={c.candidateName} className="h-11 w-11 text-sm" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-sm font-bold tracking-tight text-slate-900">
              {c.candidateName}
              <Chip tone={statusTone(c.status)}>{c.status.replace(/_/g, ' ')}</Chip>
              {existing && <Chip tone="ok">offer letter {existing.status === 'sent' ? 'sent' : 'ready'}</Chip>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1"><FiBriefcase className="h-3 w-3 text-slate-400" />{c.jobTitle || 'Role TBD'}</span>
              <span className="inline-flex items-center gap-1"><FiMapPin className="h-3 w-3 text-slate-400" />{c.location || 'Location on file'}</span>
              <span className="inline-flex items-center gap-1"><FiMail className="h-3 w-3 text-slate-400" />{c.candidateEmail || 'no email on file'}</span>
            </div>
          </div>
          <Chip tone={c.expectedSalary ? 'indigo' : 'neutral'}>{c.expectedSalary ? `Expected ₹${c.expectedSalary}` : 'CTC on file'}</Chip>
        </div>
        <div className="my-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5 sm:grid-cols-4">
          {([
            ['Applied role', c.jobTitle || '—'],
            ['Department', c.department || '—'],
            ['Candidate email', c.candidateEmail || '—'],
            ['Job posted CTC', c.jobSalary ? `₹${c.jobSalary}` : 'On file'],
          ] as const).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
              <b className="mt-0.5 block truncate text-xs font-semibold text-slate-800" title={value}>{value}</b>
            </div>
          ))}
        </div>
        <div className="flex flex-nowrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-slate-600">
            <span className={`h-[7px] w-[7px] flex-none rounded-full ${existing ? 'bg-emerald-600' : 'bg-amber-500'}`} />
            {existing
              ? <>Offer letter generated — {existing.status === 'sent' ? 'already emailed to the candidate' : 'ready to send'}</>
              : isReady ? <>Ready for offer — continue to generate and send</> : <>Still in the pipeline — you can still issue the offer now</>}
          </div>
          <div className="flex flex-none gap-2">
            {existing && <Btn tone="line" sm onClick={() => onViewLetter(existing.id)}><FiEye className="h-3.5 w-3.5" />View letter</Btn>}
            <Btn onClick={() => onContinue(c.applicationId)}>{existing ? 'Regenerate offer' : 'Generate offer'}<FiArrowRight className="h-3.5 w-3.5" /></Btn>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-3">
      {/* Banner header with 3D accent + filters */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50/80 via-white to-teal-50/80 px-5 py-4 shadow-sm">
        <div className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full bg-emerald-200/30 blur-2xl" />
        <div className="relative flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Candidates ready for offer</h2>
            <p className="mt-0.5 text-xs text-slate-500"><b className="text-emerald-700">{ready.length} ready</b> now · {candidates.length} total applications — select a candidate and the generator opens with every detail filled in.</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {([['all', 'Everyone'], ['ready', 'Ready for offer'], ['pipeline', 'Rest of pipeline']] as const).map(([k, label]) => (
                <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-all duration-200 ${filter === k ? 'bg-gradient-to-r from-green-600 to-emerald-500 text-white shadow-md shadow-green-500/25' : 'border border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:text-emerald-700'}`}>{label}</button>
              ))}
            </div>
          </div>
          <Illus src="/images/offers/cand-people.png" alt="candidates" className="hidden h-24 w-24 flex-none sm:block" />
        </div>
      </div>

      {candidates.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center shadow-sm">
          <Illus src="/images/offers/of-step1-pick.png" alt="no candidates ready yet" className="mx-auto h-24 w-24 rounded-xl object-cover opacity-90" />
          <p className="mt-2 text-sm font-semibold text-slate-700">No applications from Recruitment yet</p>
          <p className="mt-1 text-xs text-slate-400">Once candidates apply to your job postings they appear here. You can still issue an offer manually from the Generate Offer Letter tab.</p>
        </div>
      ) : (
        <>
          {showReady && (
            <>
              {ready.length === 0 && filter === 'ready' ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center shadow-sm">
                  <Illus src="/images/offers/of-step1-pick.png" alt="none ready" className="mx-auto h-20 w-20 rounded-xl object-cover opacity-80" />
                  <p className="mt-2 text-sm font-semibold text-slate-700">No candidates at a ready-for-offer stage</p>
                  <p className="mt-1 text-xs text-slate-400">Move candidates to Shortlisted / Interview in Recruitment, or open the &quot;Rest of pipeline&quot; filter to issue an offer anyway.</p>
                </div>
              ) : ready.map(card)}
            </>
          )}
          {showRest && rest.length > 0 && (
            <>
              <div className="flex items-center gap-2 pt-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Rest of the pipeline — offers can still be issued</span>
                <span className="h-px flex-1 bg-slate-100" />
              </div>
              {rest.map(card)}
            </>
          )}
        </>
      )}
    </div>
  );
}

// ───────────────────── tab 03 · generate the offer letter ─────────────────────

function GenerateTab({ candidates, departments, prefillAppId, templates, companyQuery, onBack, onGenerated, onCreateTemplate }: {
  candidates: CandidateOption[];
  departments: string[];
  prefillAppId: string | null;
  templates: TemplateRow[];
  companyQuery: string;
  onBack: () => void;
  onGenerated: (letter: { id: string; title: string; content: string; recipientName?: string | null; recipientEmail?: string | null }) => void;
  onCreateTemplate: () => void;
}) {
  const meta = letterTypeMeta('offer_letter');
  const [genSource, setGenSource] = useState<'candidate' | 'manual'>('candidate');
  const [genApplicationId, setGenApplicationId] = useState('');
  const [genTemplateId, setGenTemplateId] = useState('');
  const [genRecipient, setGenRecipient] = useState('');
  const [genEmail, setGenEmail] = useState('');
  const [genValues, setGenValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // R82-parity — payroll CTC annexure for the offer letter
  const [useCtc, setUseCtc] = useState(true);
  const [ctcAmount, setCtcAmount] = useState('');
  const [ctcCountry, setCtcCountry] = useState('IND');
  const [ctcType, setCtcType] = useState<'ANNUAL' | 'MONTHLY'>('ANNUAL');
  const [ctcPf, setCtcPf] = useState(true);
  const [ctcEsi, setCtcEsi] = useState(true);
  const [ctcTemplates, setCtcTemplates] = useState<Array<{ id: string; name: string }>>([]);
  const [ctcTemplateId, setCtcTemplateId] = useState('');
  const [ctcPreview, setCtcPreview] = useState<Record<string, any> | null>(null);
  const [calcBusy, setCalcBusy] = useState(false);

  const isoPlusDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

  // Indian ATS salary strings ("3.5-4LPA", "4-5LPA", "6.5 LPA", "600000")
  // → an annual rupee figure for the CTC annexure + {{ctc}} merge field.
  const salaryToAnnual = (s: string | null | undefined): string => {
    if (!s) return '';
    const nums = (s.match(/\d+(\.\d+)?/g) || []).map(Number);
    if (nums.length === 0) return '';
    const last = nums[nums.length - 1];
    if (/lpa|lakh|lac/i.test(s) || (/-/.test(s) && last > 0 && last <= 100)) return String(Math.round(last * 100000));
    return String(Math.round(last));
  };

  const applyCandidate = useCallback((applicationId: string) => {
    setGenApplicationId(applicationId);
    const c = candidates.find((x) => x.applicationId === applicationId);
    if (!c) return;
    setGenRecipient(c.candidateName);
    setGenEmail(c.candidateEmail || '');
    const annual = salaryToAnnual(c.expectedSalary || c.jobSalary);
    if (annual) setCtcAmount(annual);
    // 2026-12 brief — EVERY field auto-fetches from the candidate; the
    // department auto-fills too but stays a dropdown so HR can override it.
    setGenValues((v) => ({
      ...v,
      candidateName: c.candidateName,
      jobTitle: v.jobTitle || c.jobTitle || '',
      department: v.department || c.department || '',
      postingLocation: v.postingLocation || c.location || '',
      candidateLocation: v.candidateLocation || c.location || '',
      ctc: v.ctc || c.expectedSalary || annual || '',
      candidateEmail: c.candidateEmail || '',
      offerDate: v.offerDate || isoPlusDays(0),
      joiningDate: v.joiningDate || isoPlusDays(30),
      validUntil: v.validUntil || isoPlusDays(30),
      probationMonths: v.probationMonths || '6',
    }));
  }, [candidates]);

  // Prefill from the Candidates tab "Generate offer" action
  useEffect(() => {
    if (prefillAppId) {
      setGenSource('candidate');
      applyCandidate(prefillAppId);
    }
  }, [prefillAppId, applyCandidate]);

  useEffect(() => {
    fetch('/api/payroll/ctc-calculator', { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((d) => setCtcTemplates(Array.isArray(d?.data) ? d.data.map((t: { id: string; name: string }) => ({ id: t.id, name: t.name })) : []))
      .catch(() => setCtcTemplates([]));
  }, []);

  // Debounced live CTC preview via the payroll calculator API
  useEffect(() => {
    if (!useCtc) { setCtcPreview(null); return; }
    const amt = Number(String(ctcAmount || '').replace(/[^0-9.]/g, ''));
    if (!amt || amt <= 0) { setCtcPreview(null); return; }
    setCalcBusy(true);
    const t = setTimeout(async () => {
      try {
        const payload: Record<string, unknown> = { ctcAmount: amt, countryCode: ctcCountry, ctcType };
        if (ctcTemplateId) payload.templateId = ctcTemplateId;
        if (ctcCountry === 'IND') { payload.includePF = ctcPf; payload.includeESI = ctcEsi; }
        const res = await fetch('/api/payroll/ctc-calculator', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(payload) });
        const d = await res.json().catch(() => null);
        if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
        const result = d?.data || null;
        setCtcPreview(result);
        const annual = Number(result?.ctcAnnual || 0);
        if (annual > 0) setGenValues((v) => ({ ...v, ctc: formatIndianNumber(annual) }));
      } catch {
        setCtcPreview(null);
      } finally {
        setCalcBusy(false);
      }
    }, 500);
    return () => clearTimeout(t);
  }, [useCtc, ctcAmount, ctcCountry, ctcType, ctcTemplateId, ctcPf, ctcEsi]);

  const sumCtcBucket = (v: unknown): number => {
    if (Array.isArray(v)) return v.reduce((s, r: any) => s + Number(r?.annual || 0), 0);
    if (v && typeof v === 'object') return Object.values(v as Record<string, any>).reduce((s: number, r: any) => s + Number(r?.annual || 0), 0);
    return 0;
  };

  const switchSource = (s: 'candidate' | 'manual') => {
    setGenSource(s);
    setGenApplicationId('');
    setGenValues({});
    setGenEmail('');
  };

  const generate = async () => {
    setBusy(true);
    try {
      const dataPayload: Record<string, unknown> = { ...genValues };
      if (useCtc && ctcPreview) {
        dataPayload.ctcBreakdown = ctcPreview;
        dataPayload.ctcAnnual = Number(ctcPreview.ctcAnnual || 0);
      }
      const payload: Record<string, unknown> = {
        type: 'offer_letter',
        templateId: genTemplateId || undefined,
        recipientName: genRecipient || undefined,
        recipientEmail: genEmail.trim() || undefined,
        candidateApplicationId: genApplicationId || undefined,
        data: dataPayload,
        sourceModule: genSource === 'candidate' ? 'recruitment' : undefined,
        sourceId: genApplicationId || undefined,
        companyId: companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined,
      };
      const res = await fetch('/api/hr-letters/letters', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(payload) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success('Offer letter generated on the company letterhead');
      onGenerated({ id: d.letter.id, title: d.letter.title, content: d.letter.content, recipientName: d.letter.recipientName || genRecipient || null, recipientEmail: d.letter.recipientEmail || genEmail || null });
    } catch (e) {
      toast.error((e as Error).message || 'Generation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Header banner with 3D accent */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50/80 via-white to-teal-50/80 px-5 py-4 shadow-sm">
        <div className="pointer-events-none absolute -right-6 -top-10 h-32 w-32 rounded-full bg-teal-200/30 blur-2xl" />
        <div className="relative flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Generate offer letter <span className="font-semibold text-slate-400">· printed on the company letterhead</span></h2>
            <p className="mt-0.5 text-xs text-slate-500">Every field auto-fetches from the selected candidate — role, department (dropdown, pre-selected), location, CTC and dates. Override anything before generating.</p>
          </div>
          <Illus src="/images/offers/of-step2-template.png" alt="picking an offer template" className="hidden h-24 w-24 flex-none rounded-xl object-cover sm:block" />
        </div>
        <div className="relative mt-3">
          <Btn tone="line" sm onClick={onBack}><FiArrowLeft className="h-3.5 w-3.5" />Back to candidates</Btn>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {/* Source selector */}
        <div className="rounded-2xl border border-slate-100 bg-slate-50/80 p-3 space-y-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><FiUsers className="h-3.5 w-3.5 text-emerald-600" />Generate for — pick a candidate from the ATS or enter the details manually:</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {([['candidate', 'Candidate (Recruitment ATS)', 'auto-fills role, department, location & CTC'], ['manual', 'Manual entry', 'type the details yourself']] as const).map(([key, label, sub]) => (
              <button key={key} onClick={() => switchSource(key)}
                className={`text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-all duration-200 ${genSource === key ? 'border-emerald-500 bg-gradient-to-br from-emerald-50 to-white text-emerald-800 shadow-md shadow-emerald-500/10' : 'border-slate-200 bg-white text-slate-500 hover:border-emerald-300 hover:bg-emerald-50/40'}`}>
                <div>{label}</div>
                <div className="text-[10px] font-normal opacity-80 mt-0.5">{sub}</div>
              </button>
            ))}
          </div>
          {genSource === 'candidate' && (
            <Field label={`Candidate (from Recruitment ATS)${candidates.length === 0 ? ' — no candidates ready yet' : ''}`}>
              <select value={genApplicationId} onChange={(e) => applyCandidate(e.target.value)} disabled={candidates.length === 0} className={`${inputCls} disabled:bg-slate-100`}>
                <option value="">— select a candidate —</option>
                {candidates.map((c) => <option key={c.applicationId} value={c.applicationId}>{c.candidateName} — {c.jobTitle || 'role TBD'}{c.department ? ` (${c.department})` : ''}{c.status ? ` · ${c.status}` : ''}</option>)}
              </select>
            </Field>
          )}
          {genSource === 'candidate' && (
            <p className="text-[11px] text-slate-400">Job title, department, posting location and CTC flow in from the job posting the candidate applied to — override any field below if needed.</p>
          )}
        </div>

        {/* Template + recipient */}
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Offer template">
            <div className="flex gap-1.5">
              <select value={genTemplateId} onChange={(e) => setGenTemplateId(e.target.value)} className={`${inputCls} bg-white min-w-0 flex-1`}>
                <option value="">Company default</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.aiGenerated ? ' · AI' : ''}</option>)}
              </select>
              <Btn tone="line" sm onClick={onCreateTemplate} title="Create a new offer template"><FiPlus className="h-3.5 w-3.5" /></Btn>
            </div>
            <p className="mt-1 text-[10px] text-slate-400">{templates.length === 0 ? 'No offer templates yet — the built-in standard offer is used. Use the + button to create one.' : 'Pick one of the company offer templates.'}</p>
          </Field>
          <Field label="Recipient name (auto-filled from the candidate)">
            <input value={genRecipient} onChange={(e) => setGenRecipient(e.target.value)} placeholder={FIELD_HINTS.candidateName} className={inputCls} />
          </Field>
          <Field label="Email ID (auto-filled — used by Send)">
            <input type="email" value={genEmail} onChange={(e) => setGenEmail(e.target.value)} placeholder={FIELD_HINTS.candidateEmail} className={inputCls} />
          </Field>
        </div>

        {/* Offer fields — everything auto-fills from the selected candidate */}
        {meta && meta.fields.length > 0 && (
          <div className="mt-4">
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-500"><FiFileText className="h-3.5 w-3.5 text-emerald-600" />Offer fields <span className="font-normal text-slate-400">— all auto-filled from the candidate, edit anything before generating</span></p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {meta.fields.map((f) => (
                <Field key={f.key} label={f.label}>
                  {f.key === 'department' ? (
                    <select value={genValues[f.key] || ''} onChange={(e) => setGenValues((v) => ({ ...v, [f.key]: e.target.value }))} className={`${inputCls} bg-white`}>
                      <option value="">— select department —</option>
                      {Array.from(new Set([...departments, genValues[f.key] || ''].filter(Boolean))).map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  ) : /^(offerDate|joiningDate|validUntil)$/.test(f.key) ? (
                    <input type="date" value={genValues[f.key] || ''} onChange={(e) => setGenValues((v) => ({ ...v, [f.key]: e.target.value }))} className={inputCls} />
                  ) : (
                    <input value={genValues[f.key] || ''} onChange={(e) => setGenValues((v) => ({ ...v, [f.key]: e.target.value }))} placeholder={fieldHint(f.key)} className={inputCls} />
                  )}
                </Field>
              ))}
            </div>
          </div>
        )}

        {/* CTC annexure — payroll calculator, with 3D accent */}
        <div className="relative mt-4 overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 to-white p-3 shadow-sm space-y-2">
          <Illus src="/images/offers/of-step3-ctc.png" alt="salary and CTC discussion" className="pointer-events-none absolute -right-2 -top-4 hidden h-24 w-24 rounded-xl object-cover opacity-90 md:block" />
          <div className="flex items-center justify-between pr-24">
            <label className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
              <input type="checkbox" checked={useCtc} onChange={(e) => setUseCtc(e.target.checked)} className="accent-emerald-600" />
              Attach CTC structure — computed by the payroll CTC calculator and printed as &quot;Annexure — Compensation Structure&quot; inside the offer letter
            </label>
            {calcBusy && <span className="text-[11px] font-semibold text-emerald-500">calculating…</span>}
          </div>
          {useCtc && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Field label="CTC amount"><input value={ctcAmount} onChange={(e) => setCtcAmount(e.target.value)} placeholder="600000" inputMode="decimal" className={inputCls} /></Field>
                <Field label="Country">
                  <select value={ctcCountry} onChange={(e) => setCtcCountry(e.target.value)} className={`${inputCls} bg-white`}><option value="IND">India</option><option value="USA">USA</option></select>
                </Field>
                <Field label="Type">
                  <select value={ctcType} onChange={(e) => setCtcType(e.target.value as 'ANNUAL' | 'MONTHLY')} className={`${inputCls} bg-white`}><option value="ANNUAL">Annual</option><option value="MONTHLY">Monthly</option></select>
                </Field>
                <Field label={`Structure template${ctcTemplates.length ? '' : ' (standard breakup)'}`}>
                  <select value={ctcTemplateId} onChange={(e) => setCtcTemplateId(e.target.value)} className={`${inputCls} bg-white`}><option value="">Standard calculator breakup</option>{ctcTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
                </Field>
              </div>
              {ctcCountry === 'IND' && (
                <div className="flex flex-wrap gap-4 text-xs text-slate-600">
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={ctcPf} onChange={(e) => setCtcPf(e.target.checked)} className="accent-emerald-600" />Include PF</label>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={ctcEsi} onChange={(e) => setCtcEsi(e.target.checked)} className="accent-emerald-600" />Include ESI</label>
                </div>
              )}
              {ctcPreview && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="rounded-xl border border-emerald-100 bg-white px-3 py-2 shadow-sm"><div className="flex items-center gap-1 text-slate-400"><FiDollarSign className="h-3 w-3" />Annual CTC</div><div className="font-bold text-emerald-800">₹{formatIndianNumber(Number(ctcPreview.ctcAnnual || 0))}</div></div>
                  <div className="rounded-xl border border-emerald-100 bg-white px-3 py-2 shadow-sm"><div className="text-slate-400">Gross salary / yr</div><div className="font-bold text-emerald-800">₹{formatIndianNumber(Number(ctcPreview.grossSalary?.annual || 0))}</div></div>
                  <div className="rounded-xl border border-emerald-100 bg-white px-3 py-2 shadow-sm"><div className="text-slate-400">Employer contrib. / yr</div><div className="font-bold text-emerald-800">₹{formatIndianNumber(sumCtcBucket(ctcPreview.employerContributions))}</div></div>
                  <div className="rounded-xl border border-emerald-100 bg-white px-3 py-2 shadow-sm"><div className="text-slate-400">Net take-home / yr</div><div className="font-bold text-emerald-800">₹{formatIndianNumber(Number(ctcPreview.netTakeHome?.annual || 0))}</div></div>
                </div>
              )}
              <p className="text-[10px] font-medium text-emerald-700/70">The Annual CTC merge field fills in automatically — you can still override it in the fields above.</p>
            </>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400">The generated letter opens for review — send it to the candidate by email from the preview (offer emails also carry the candidate portal login &amp; accept link).</p>
          <Btn onClick={generate} disabled={busy || !genRecipient.trim()} title={!genRecipient.trim() ? 'Pick a candidate or type the recipient name first' : 'Generate the offer letter'}>{busy ? 'Generating…' : 'Generate offer letter'}<FiFileText className="h-3.5 w-3.5" /></Btn>
        </div>
      </div>
    </div>
  );
}

// ───────────────────── tab 05 · templates & letterhead (setup) ─────────────────────

function SetupTab({ sub, setSub, children }: {
  sub: 'templates' | 'letterhead';
  setSub: (s: 'templates' | 'letterhead') => void;
  children: React.ReactNode;
}) {
  const items = [
    { key: 'templates' as const, label: 'Offer Templates', icon: <FiFileText className="h-3.5 w-3.5" />, hint: 'Create & edit the offer letter templates the generator uses' },
    { key: 'letterhead' as const, label: 'Company Letterhead', icon: <FiImage className="h-3.5 w-3.5" />, hint: 'Logo, address, signatory — every offer letter prints on it' },
  ];
  return (
    <div className="space-y-3">
      <div className="thb-card p-1.5">
        <div className="flex flex-wrap gap-1">
          {items.map((it) => (
            <button
              key={it.key}
              onClick={() => setSub(it.key)}
              title={it.hint}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all duration-200 ${
                sub === it.key ? 'bg-gradient-to-r from-green-600 to-emerald-500 text-white shadow-md shadow-green-500/25' : 'text-thb-text-secondary hover:bg-slate-100 hover:text-thb-text-primary'
              }`}
            >
              {it.icon}{it.label}
            </button>
          ))}
        </div>
      </div>
      {children}
    </div>
  );
}

// ───────────────────── setup · offer templates (HR Letters engine) ─────────────────────

function OfferTemplatesTab({ templates, allTemplates, reload, companyQuery }: {
  templates: TemplateRow[];
  allTemplates: number;
  reload: () => void;
  companyQuery: string;
}) {
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<TemplateRow | null>(null);

  return (
    <div className="space-y-3">
      {/* Banner header with 3D accent */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50/80 via-white to-teal-50/80 px-5 py-4 shadow-sm">
        <div className="pointer-events-none absolute -right-8 -bottom-10 h-32 w-32 rounded-full bg-emerald-200/30 blur-2xl" />
        <div className="relative flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Offer templates <span className="font-semibold text-slate-400">· {templates.length} offer · {allTemplates} total in HR Letters</span></h2>
            <p className="mt-0.5 text-xs text-slate-500">Templates live in the HR Letters engine — the Generate Offer tab picks them up automatically. AI can draft one for you; every letter prints on the company letterhead.</p>
            <div className="mt-2.5"><Btn onClick={() => setCreating(true)}><FiPlus className="h-3.5 w-3.5" />New offer template</Btn></div>
          </div>
          <Illus src="/images/offers/of-tpl-organize.png" alt="organizing offer templates" className="hidden h-24 w-24 flex-none rounded-xl object-cover sm:block" />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {templates.map((t) => (
          <div key={t.id} className="group flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2.5">
                <IconTile tone="green" icon={<FiFileText className="h-4 w-4" />} className="h-9 w-9" />
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold tracking-tight text-slate-900">{t.name}</h3>
                  <span className="block truncate text-[11px] text-slate-400">{t.subject ? <MergeChippedText body={t.subject} max={60} className="text-[11px] text-slate-400" /> : 'no subject line'}</span>
                </div>
              </div>
              {t.aiGenerated && <Chip tone="indigo">AI</Chip>}
            </div>
            <div className="min-h-[42px] rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-2">
              <MergeChippedText body={t.body} max={170} className="text-xs leading-relaxed text-slate-500" />
            </div>
            <p className="text-[11px] text-slate-400">{extractMergeFields(t.body).length} merge fields · letterhead {t.useLetterhead ? 'on' : 'off'} · {t.status}</p>
            <div className="mt-auto flex gap-2 pt-1">
              <Btn tone="line" sm onClick={() => setEditing(t)}><FiEdit2 className="h-3.5 w-3.5" />Edit</Btn>
              <Btn tone="ghost" sm onClick={async () => {
                if (!confirm(`Delete template "${t.name}"?`)) return;
                const r = await fetch(`/api/hr-letters/templates/${t.id}${companyQuery ? `?${companyQuery}` : ''}`, { method: 'DELETE', headers: getAuthHeaders() });
                if (r.ok) { toast.success('Template deleted'); reload(); } else toast.error('Delete failed');
              }}><FiTrash2 className="h-3.5 w-3.5" />Delete</Btn>
            </div>
          </div>
        ))}
        {templates.length === 0 && (
          <div className="col-span-full rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center shadow-sm">
            <Illus src="/images/offers/of-tpl-organize.png" alt="no templates yet" className="mx-auto h-24 w-24 rounded-xl object-cover opacity-90" />
            <p className="mt-2 text-sm font-semibold text-slate-700">No offer templates yet</p>
            <p className="mt-1 text-xs text-slate-400">Create one manually or let AI draft it — the built-in standard offer is used until then.</p>
          </div>
        )}
      </div>

      {(creating || editing) && (
        <OfferTemplateEditor
          template={editing}
          companyQuery={companyQuery}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSaved={() => { setCreating(false); setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

function OfferTemplateEditor({ template, onClose, onSaved, companyQuery }: {
  template: TemplateRow | null;
  onClose: () => void;
  onSaved: () => void;
  companyQuery: string;
}) {
  const [name, setName] = useState(template?.name || '');
  const [subject, setSubject] = useState(template?.subject || '');
  const [body, setBody] = useState(template?.body || '');
  const [useLetterhead, setUseLetterhead] = useState(template?.useLetterhead !== false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const meta = letterTypeMeta('offer_letter');

  const runAi = async (persist?: boolean) => {
    setAiBusy(true);
    try {
      const res = await fetch('/api/hr-letters/templates/generate', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ type: 'offer_letter', prompt: aiPrompt, templateId: template?.id, persist, name: name || undefined }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      setSubject(d.subject || subject);
      setBody(d.body || body);
      if (d.note) toast(d.note); else toast.success(d.aiGenerated ? 'AI drafted the offer template — review and save' : 'Standard offer template loaded');
      if (persist && d.template) onSaved();
    } catch (e) {
      toast.error((e as Error).message || 'AI generation failed');
    } finally {
      setAiBusy(false);
    }
  };

  const save = async () => {
    if (!name.trim()) { toast.error('Template name is required'); return; }
    if (!body.trim()) { toast.error('Template body is required'); return; }
    try {
      const payload = {
        name, type: 'offer_letter', subject, body, useLetterhead,
        moduleMappings: [{ module: 'recruitment' }],
        mergeFields: extractMergeFields(body).map((k) => ({ key: k, label: k.replace(/_/g, ' ') })),
        sourceType: template?.sourceType || 'manual',
      };
      const res = template
        ? await fetch(`/api/hr-letters/templates/${template.id}${companyQuery ? `?${companyQuery}` : ''}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(payload) })
        : await fetch(`/api/hr-letters/templates${companyQuery ? `?${companyQuery}` : ''}`, { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ ...payload, companyId: companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success(template ? 'Template updated' : 'Template created');
      onSaved();
    } catch (e) {
      toast.error((e as Error).message || 'Save failed');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between bg-gradient-to-r from-emerald-700 via-green-600 to-teal-600 px-5 py-3 text-white">
          <h3 className="flex items-center gap-2 text-sm font-bold">{template ? <><FiEdit2 className="h-4 w-4" />Edit offer template</> : <><FiPlus className="h-4 w-4" />New offer template</>}</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15"><FiX className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Template name">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Graduate Engineer Offer 2026" className={inputCls} />
            </Field>
            <Field label="Subject line (supports merge fields)">
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Offer of Employment — {{candidateName}}" className={inputCls} />
            </Field>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 to-white p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-900"><IconTile tone="emerald" icon={<FiZap className="h-3.5 w-3.5" />} className="h-7 w-7" />AI draft — offer letter</div>
            <input value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="Optional instructions, e.g. mention 6-month performance bonus and Bengaluru location" className={inputCls} />
            <div className="flex flex-wrap gap-2">
              <Btn sm onClick={() => runAi(false)} disabled={aiBusy}>{aiBusy ? 'Drafting…' : template ? 'Regenerate with AI' : 'Draft with AI'}</Btn>
              <Btn tone="line" sm onClick={() => { if (!name) setName('Offer Letter (AI)'); runAi(true); }} disabled={aiBusy}>Draft &amp; save as new</Btn>
            </div>
          </div>
          <Field label="Body (HTML — use {{placeholder}} merge fields)">
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={12} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/10" />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {[...(meta?.fields || []), { key: 'companyName', label: 'Company' }, { key: 'date', label: 'Date' }, { key: 'signatoryName', label: 'Signatory Name' }, { key: 'signatoryTitle', label: 'Signatory Title' }].map((f) => (
              <button key={f.key} onClick={() => setBody((b) => `${b} {{${f.key}}}`)} title={f.label} className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 border border-slate-200 transition">{'{{'}{f.key}{'}}'}</button>
            ))}
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={useLetterhead} onChange={(e) => setUseLetterhead(e.target.checked)} className="accent-emerald-600" />Print on company letterhead (auto-built from the Letterhead tab)
          </label>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50/60">
          <Btn tone="line" onClick={onClose}>Cancel</Btn>
          <Btn onClick={save}>{template ? 'Save changes' : 'Create template'}</Btn>
        </div>
      </div>
    </div>
  );
}

// ───────────────────── tab 04 · sent offers ─────────────────────

function LettersTab({ letters, onGenerateNew, onView, onSend, reload }: {
  letters: LetterRow[];
  onGenerateNew: () => void;
  onView: (id: string) => void;
  onSend: (letter: SendDialogLetter) => void;
  reload: () => void;
}) {
  return (
    <div className="space-y-3">
      {/* Banner header with 3D accent */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50/80 via-white to-teal-50/80 px-5 py-4 shadow-sm">
        <div className="pointer-events-none absolute -right-6 -top-10 h-32 w-32 rounded-full bg-teal-200/30 blur-2xl" />
        <div className="relative flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Sent offers <span className="font-semibold text-slate-400">· {letters.length} total · {letters.filter((l) => l.status === 'sent').length} emailed</span></h2>
            <p className="mt-0.5 text-xs text-slate-500">Every generated offer letter — view it, send it by email (with the candidate-portal login &amp; accept link), or clean it up.</p>
            <div className="mt-2.5"><Btn onClick={onGenerateNew}><FiPlus className="h-3.5 w-3.5" />New offer letter</Btn></div>
          </div>
          <Illus src="/images/offers/of-step5-send.png" alt="sending an offer" className="hidden h-24 w-24 flex-none rounded-xl object-cover sm:block" />
        </div>
      </div>

      {letters.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center shadow-sm">
          <Illus src="/images/offers/dash-envelope.png" alt="no offers yet" className="mx-auto h-24 w-24 opacity-80" />
          <p className="mt-2 text-sm font-semibold text-slate-700">No offer letters generated yet</p>
          <p className="mt-1 text-xs text-slate-400">Pick a candidate on the Candidates tab and continue — the generated letter lands here.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white px-4 py-2 shadow-sm">
          <table className="w-full">
            <thead>
              <tr>
                {['Letter', 'Recipient', 'Source', 'Date', 'Status', ''].map((h) => (
                  <th key={h} className="px-2.5 pb-2 pt-1 text-left text-[10px] font-bold uppercase tracking-wider text-slate-400">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {letters.map((l) => (
                <tr key={l.id} className="border-t border-slate-100 transition hover:bg-emerald-50/40">
                  <td className="px-2.5 py-2.5 text-xs">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={l.recipientName} className="h-8 w-8 text-[10px]" />
                      <div className="min-w-0">
                        <b className="block truncate font-bold text-slate-900">{l.title}</b>
                        <div className="mt-0.5 text-[11px] text-slate-400">{letterTypeMeta(l.type)?.label || l.type}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-2.5 py-2.5 text-xs text-slate-600">{l.recipientName || '—'}{l.recipientEmail ? <div className="text-[11px] text-slate-400">{l.recipientEmail}</div> : null}</td>
                  <td className="px-2.5 py-2.5"><Chip tone="neutral">{l.sourceModule || 'manual'}</Chip></td>
                  <td className="px-2.5 py-2.5 text-xs text-slate-600"><span className="inline-flex items-center gap-1"><FiClock className="h-3 w-3 text-slate-400" />{new Date(l.createdAt).toLocaleDateString()}</span></td>
                  <td className="px-2.5 py-2.5">{l.status === 'sent' ? <Chip tone="ok">sent</Chip> : <Chip tone="warn">generated</Chip>}</td>
                  <td className="px-2.5 py-2.5 text-right whitespace-nowrap">
                    <button onClick={() => onView(l.id)} className="rounded-lg px-2 py-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700" title="View letter"><FiEye className="w-4 h-4 inline" /></button>
                    <button onClick={() => onSend({ id: l.id, title: l.title, recipientName: l.recipientName, recipientEmail: l.recipientEmail || null, type: l.type })} className="rounded-lg px-2 py-1 text-emerald-600 transition hover:bg-emerald-50" title="Send (email + Direct Offline Hire)"><FiSend className="w-4 h-4 inline" /></button>
                    <button onClick={async () => { if (!confirm('Delete this offer letter?')) return; await fetch(`/api/hr-letters/letters/${l.id}`, { method: 'DELETE', headers: getAuthHeaders() }); reload(); }} className="rounded-lg px-2 py-1 text-red-500 transition hover:bg-red-50" title="Delete"><FiTrash2 className="w-4 h-4 inline" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ───────────────────── tab 05 · company letterhead ─────────────────────

function LetterheadTab({ letterhead, companyName, reload, companyQuery }: {
  letterhead: LetterheadRow | null;
  companyName: string;
  reload: () => void;
  companyQuery: string;
}) {
  const [form, setForm] = useState<LetterheadRow>({
    companyName: letterhead?.companyName || companyName || '',
    logoUrl: letterhead?.logoUrl || null,
    headerImageUrl: letterhead?.headerImageUrl || null,
    addressLines: letterhead?.addressLines || '',
    contactLines: letterhead?.contactLines || '',
    footerHtml: letterhead?.footerHtml || '',
    signatureName: letterhead?.signatureName || '',
    signatureTitle: letterhead?.signatureTitle || '',
    signatureImageUrl: letterhead?.signatureImageUrl || null,
    accentColor: letterhead?.accentColor || '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof LetterheadRow, v: string | null) => setForm((f) => ({ ...f, [k]: v }));
  const readFile = (k: 'logoUrl' | 'headerImageUrl' | 'signatureImageUrl', file: File | null) => {
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) { toast.error('Image too large (max 2.5 MB)'); return; }
    const reader = new FileReader();
    reader.onload = () => set(k, String(reader.result));
    reader.readAsDataURL(file);
  };

  // AI letterhead builder — upload a sample letter (PDF/image) or paste text
  interface AiTemplateDraft { name?: string; type?: string; subject?: string; body?: string }
  const [aiBusy, setAiBusy] = useState(false);
  const [aiFile, setAiFile] = useState<{ name: string; dataUrl: string; kind: 'pdf' | 'image' } | null>(null);
  const [aiSampleText, setAiSampleText] = useState('');
  const [aiHint, setAiHint] = useState('');
  const [aiDraft, setAiDraft] = useState<AiTemplateDraft | null>(null);
  const [aiSource, setAiSource] = useState('');
  const [aiSaveBusy, setAiSaveBusy] = useState(false);

  const dominantBrandColor = (dataUrl: string): Promise<string | null> => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        const w = c.width = 160; const h = c.height = Math.max(1, Math.round(160 * (img.height / img.width)));
        const ctx = c.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          if (min > 215 || max < 30 || max - min < 30) continue;
          const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
          const cur = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
          cur.n++; cur.r += r; cur.g += g; cur.b += b;
          buckets.set(key, cur);
        }
        let best: { n: number; r: number; g: number; b: number } | null = null;
        for (const v of buckets.values()) if (!best || v.n > best.n) best = v;
        if (!best || best.n < 40) return resolve(null);
        const hex = (x: number) => Math.round(x).toString(16).padStart(2, '0');
        resolve(`#${hex(best.r / best.n)}${hex(best.g / best.n)}${hex(best.b / best.n)}`);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });

  const pickAiFile = (file: File | null) => {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    const isImg = file.type.startsWith('image/');
    if (!isPdf && !isImg) { toast.error('Upload a PDF or an image of the sample letter'); return; }
    if (file.size > 3.5 * 1024 * 1024) { toast.error('File too large (max 3.5 MB)'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result);
      setAiFile({ name: file.name, dataUrl, kind: isPdf ? 'pdf' : 'image' });
      if (isImg) {
        const color = await dominantBrandColor(dataUrl);
        if (color) { set('accentColor', color); toast(`Brand colour detected: ${color} — applied to the accent picker`); }
      }
    };
    reader.readAsDataURL(file);
  };

  const runAiBuilder = async () => {
    if (!aiFile && !aiSampleText.trim()) { toast.error('Upload a sample letter (PDF/image) or paste its text first'); return; }
    setAiBusy(true); setAiDraft(null); setAiSource('');
    try {
      const payload: Record<string, unknown> = { hint: aiHint || undefined };
      if (aiSampleText.trim()) payload.text = aiSampleText.trim();
      if (aiFile?.kind === 'pdf') payload.pdfBase64 = aiFile.dataUrl;
      const cid = companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined;
      if (cid) payload.companyId = cid;
      const res = await fetch('/api/hr-letters/letterhead/analyze', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(payload) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      const ex = d.extracted || {};
      setForm((f) => ({
        ...f,
        companyName: ex.companyName || f.companyName,
        addressLines: ex.addressLines || f.addressLines,
        contactLines: ex.contactLines || f.contactLines,
        signatureName: ex.signatureName || f.signatureName,
        signatureTitle: ex.signatureTitle || f.signatureTitle,
        accentColor: f.accentColor || ex.accentColor || '',
      }));
      setAiDraft(d.templateDraft || null);
      setAiSource(d.source || '');
      toast.success('AI designed your letterhead — review the fields below and save');
    } catch (e) {
      toast.error((e as Error).message || 'AI letterhead design failed');
    } finally {
      setAiBusy(false);
    }
  };

  const saveAiDraftTemplate = async () => {
    if (!aiDraft?.body) return;
    setAiSaveBusy(true);
    try {
      const cid = companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined;
      const res = await fetch(`/api/hr-letters/templates${companyQuery ? `?${companyQuery}` : ''}`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          name: aiDraft.name || 'AI sample template',
          type: aiDraft.type || 'custom',
          subject: aiDraft.subject || '',
          body: aiDraft.body,
          useLetterhead: true,
          moduleMappings: [],
          aiGenerated: true,
          sourceType: 'ai',
          companyId: cid,
        }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success('Template saved from the sample letter');
      setAiDraft(null);
      reload();
    } catch (e) {
      toast.error((e as Error).message || 'Saving template failed');
    } finally {
      setAiSaveBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/hr-letters/letterhead${companyQuery ? `?${companyQuery}` : ''}`, {
        method: 'PUT', headers: getAuthHeaders(),
        body: JSON.stringify({ ...form, companyId: companyQuery ? new URLSearchParams(companyQuery).get('companyId') : undefined }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      toast.success('Letterhead saved — every offer letter now prints on it');
      reload();
    } catch (e) {
      toast.error((e as Error).message || 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const preview = useMemo(() => wrapWithLetterhead('<p>Dear Candidate,</p><p>This is a preview of your company letterhead. Every generated offer letter prints on this page automatically.</p><p>Sincerely,</p><p><strong>HR Team</strong></p>', form as any, companyName || form.companyName || ''), [form, companyName]);

  return (
    <div className="space-y-3">
      {/* Banner header with 3D accent */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50/80 via-white to-teal-50/80 px-5 py-4 shadow-sm">
        <div className="pointer-events-none absolute -right-8 -bottom-10 h-32 w-32 rounded-full bg-emerald-200/30 blur-2xl" />
        <div className="relative flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Company letterhead <span className="font-semibold text-slate-400">· upload once, every offer letter prints on it</span></h2>
            <p className="mt-0.5 text-xs text-slate-500">Logo, contact line, address, signatory and brand colour — the generator wraps every offer letter in this letterhead automatically.</p>
          </div>
          <Illus src="/images/offers/lh-branding.png" alt="letterhead branding" className="hidden h-24 w-24 flex-none sm:block" />
        </div>
      </div>

      {/* AI letterhead builder */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 to-white p-4 shadow-sm space-y-3">
        <Illus src="/images/offers/lh-branding.png" alt="AI letterhead" className="pointer-events-none absolute -right-2 -top-2 hidden h-24 w-24 opacity-90 md:block" />
        <div className="flex items-center gap-2 pr-24">
          <IconTile tone="emerald" icon={<FiZap className="h-4 w-4" />} className="h-9 w-9" />
          <div>
            <p className="text-sm font-bold text-slate-900">AI Letterhead Builder — upload a sample letter, the AI designs it for you</p>
            <p className="text-xs text-slate-500 mt-0.5">Upload it (PDF), drop an image, or paste its text — the AI fills the company name, address, contact line and signatory, detects the brand colour and can draft a matching letter template.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Sample letter (PDF ≤ 3.5 MB — full AI extraction)">
            <input type="file" accept="application/pdf,image/*" onChange={(e) => pickAiFile(e.target.files?.[0] || null)} className="mt-1 w-full text-xs file:mr-2 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-emerald-600 file:text-white file:text-xs file:font-semibold file:cursor-pointer" />
            {aiFile && <span className="block mt-1 text-[11px] text-slate-500 truncate">{aiFile.kind === 'pdf' ? 'PDF' : 'Image'}: {aiFile.name}</span>}
          </Field>
          <Field label="Or paste the sample letter text">
            <textarea value={aiSampleText} onChange={(e) => setAiSampleText(e.target.value)} rows={2} placeholder={'Marq AI Tech Pvt Ltd\nwww.marqaitech.com · info@marqaitech.com\n338/14, Sri Nilayam ...'} className={inputCls} />
          </Field>
          <Field label="Anything the AI should know (optional)">
            <input value={aiHint} onChange={(e) => setAiHint(e.target.value)} placeholder="e.g. use the green from the logo; signatory is the FOUNDER & CEO" className={inputCls} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn onClick={runAiBuilder} disabled={aiBusy}><FiZap className="h-3.5 w-3.5" />{aiBusy ? 'Designing your letterhead…' : 'Design my letterhead with AI'}</Btn>
          <span className="text-[11px] text-slate-400">Images also auto-detect the brand accent colour from the pixels.</span>
        </div>
        {aiDraft?.body && (
          <div className="rounded-2xl border border-emerald-200 bg-white p-3 space-y-2 shadow-sm">
            <p className="text-xs font-semibold text-emerald-800">AI also drafted a reusable letter template from this sample — “{aiDraft.name || 'Untitled'}”{aiSource ? ` · analysed by ${aiSource === 'ai' ? 'AI' : 'rules engine'}` : ''}</p>
            <details>
              <summary className="cursor-pointer text-[11px] font-semibold text-slate-500">Preview the drafted template</summary>
              <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50 p-2.5">
                <MergeChippedText body={aiDraft.body} max={600} className="text-[11px] leading-relaxed text-slate-600" />
              </div>
            </details>
            <Btn tone="line" sm onClick={saveAiDraftTemplate} disabled={aiSaveBusy}><FiPlus className="h-3.5 w-3.5" />{aiSaveBusy ? 'Saving…' : 'Save as company template'}</Btn>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Company name (as printed)"><input value={form.companyName || ''} onChange={(e) => set('companyName', e.target.value)} className={inputCls} /></Field>
            <Field label="Logo (PNG/JPG ≤ 2.5 MB)"><input type="file" accept="image/*" onChange={(e) => readFile('logoUrl', e.target.files?.[0] || null)} className="mt-1 w-full text-xs" /></Field>
            <Field label="Contact line (shown under the company name)" className="sm:col-span-2"><input value={form.contactLines || ''} onChange={(e) => set('contactLines', e.target.value)} placeholder="www.marqaitech.com  ·  info@marqaitech.com" className={inputCls} /></Field>
            <Field label="Full letterhead image (optional — replaces the logo + address header)" className="sm:col-span-2"><input type="file" accept="image/*" onChange={(e) => readFile('headerImageUrl', e.target.files?.[0] || null)} className="mt-1 w-full text-xs" /></Field>
          </div>
          <Field label="Registered address (one per line)">
            <textarea value={form.addressLines || ''} onChange={(e) => set('addressLines', e.target.value)} rows={3} className={inputCls} />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Signatory name"><input value={form.signatureName || ''} onChange={(e) => set('signatureName', e.target.value)} className={inputCls} /></Field>
            <Field label="Signatory title"><input value={form.signatureTitle || ''} onChange={(e) => set('signatureTitle', e.target.value)} className={inputCls} /></Field>
            <Field label="Signature &amp; seal image (printed between &quot;For COMPANY&quot; and the signatory name)" className="sm:col-span-2"><input type="file" accept="image/*" onChange={(e) => readFile('signatureImageUrl', e.target.files?.[0] || null)} className="mt-1 w-full text-xs" /></Field>
            <Field label="Brand accent colour (header rule &amp; corner ribbons)">
              <div className="mt-1 flex items-center gap-2">
                <input type="color" value={form.accentColor || '#16254E'} onChange={(e) => set('accentColor', e.target.value)} className="w-10 h-9 rounded-lg border border-slate-300" />
                <input value={form.accentColor || ''} onChange={(e) => set('accentColor', e.target.value)} placeholder="#16254E" className={inputCls} />
              </div>
            </Field>
          </div>
          <Field label="Footer (plain text or HTML)">
            <textarea value={form.footerHtml || ''} onChange={(e) => set('footerHtml', e.target.value)} rows={2} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono focus:border-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-500/10" />
          </Field>
          <Btn onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save letterhead'}</Btn>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col">
          <p className="mb-2 text-sm font-bold text-slate-900">Live preview <span className="ml-1 text-[10px] font-semibold text-slate-400">exactly how offer letters will print</span></p>
          <iframe title="offer letterhead preview" srcDoc={preview} className="min-h-[480px] w-full flex-1 rounded-xl border border-slate-100 bg-slate-50" />
        </div>
      </div>
    </div>
  );
}
