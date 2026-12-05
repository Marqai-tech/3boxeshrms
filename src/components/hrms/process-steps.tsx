'use client';

/**
 * ProcessSteps — the numbered workflow strip used across the recruitment
 * module (Post Jobs, Interview Management, My Interviews, Offer Management).
 *
 * Every tab shows ITS OWN lifecycle as "Step 1 · Step 2 · …" cards, each
 * carrying a matching 3D human-interaction illustration, so a user can see
 * at a glance how many steps the process has and what happens next.
 *
 * Design: pastel accent tiles rotate through the HRMS palette (emerald /
 * teal / amber / violet / rose), connecting rail between steps, collapses
 * to a horizontal scroll on mobile. Purely presentational — no state.
 */
import Image from 'next/image';

export interface ProcessStep {
  /** Short step title, e.g. "Requisition approved" */
  title: string;
  /** One-line description of what happens in this step */
  desc: string;
  /** 3D illustration for this step (served from /images/...) */
  img: string;
}

const ACCENTS = [
  { chip: 'bg-emerald-600', tile: 'bg-emerald-50', ring: 'group-hover:ring-emerald-300' },
  { chip: 'bg-teal-600', tile: 'bg-teal-50', ring: 'group-hover:ring-teal-300' },
  { chip: 'bg-amber-500', tile: 'bg-amber-50', ring: 'group-hover:ring-amber-300' },
  { chip: 'bg-violet-600', tile: 'bg-violet-50', ring: 'group-hover:ring-violet-300' },
  { chip: 'bg-rose-500', tile: 'bg-rose-50', ring: 'group-hover:ring-rose-300' },
  { chip: 'bg-green-600', tile: 'bg-green-50', ring: 'group-hover:ring-green-300' },
];

export function ProcessSteps({ steps, label = 'Process steps' }: { steps: ProcessStep[]; label?: string }) {
  return (
    <section aria-label={label} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-gradient-to-r from-emerald-50/70 via-white to-teal-50/70 px-3.5 py-2">
        <h3 className="text-[12px] font-bold uppercase tracking-wide text-emerald-800">{label}</h3>
        <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">{steps.length} steps</span>
      </div>
      <ol className="flex gap-0 overflow-x-auto p-2.5 max-lg:snap-x">
        {steps.map((s, i) => {
          const a = ACCENTS[i % ACCENTS.length];
          return (
            <li key={s.title} className="group relative flex min-w-[148px] flex-1 flex-col items-center gap-1.5 px-2 py-1.5 text-center max-lg:snap-start">
              {/* connector rail */}
              {i > 0 && (
                <span aria-hidden className="pointer-events-none absolute left-0 top-[52px] hidden h-0.5 w-full -translate-x-1/2 bg-gradient-to-r from-slate-200 to-slate-300 lg:block" style={{ width: '100%', left: '50%' }} />
              )}
              <span className={`relative z-10 inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold text-white shadow-sm ${a.chip}`}>
                {i + 1}
              </span>
              <span className={`relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl ring-2 ring-transparent transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-md ${a.tile} ${a.ring}`}>
                <Image src={s.img} alt={`${s.title} illustration`} width={64} height={64} className="h-full w-full object-cover" />
              </span>
              <span className="text-[11.5px] font-bold leading-tight text-slate-800">Step {i + 1} · {s.title}</span>
              <span className="text-[10px] leading-snug text-slate-400">{s.desc}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
