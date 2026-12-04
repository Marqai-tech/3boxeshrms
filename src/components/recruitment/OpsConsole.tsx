'use client';

/**
 * 3Boxes HRMS — Ops Console shared components (2026-12 mock 4 + mock 6).
 *
 * The green & white "Ops Console" style is shared by two screens:
 *   • Requisition Ops  (/requisitions)              — mock 4
 *   • Create Jobs Ops  (/recruitment?tab=jobs)      — mock 6
 *
 * Shared pieces:
 *   • <OpsGuideTips>        — the 3-column mint tip cards ("What happens",
 *                             "How to …", "Where history") with a contextual
 *                             NEXT-STEP guide strip that adapts to the
 *                             selected item's live workflow state.
 *   • <LiveActivityFeed>    — right-hand AUDIT STREAM panel.
 *   • <Avatar>              — initials avatar with a deterministic color.
 *   • <ProgressSegments>    — the X/N green segment approval progress.
 *   • helpers               — priority dot, status pill classes.
 */

import React from 'react';
import { FiActivity, FiArrowRight, FiInfo, FiZap, FiList, FiNavigation } from 'react-icons/fi';

/* ─────────────────────────── Avatar ─────────────────────────── */

const AVATAR_COLORS = [
  'bg-green-100 text-green-700', 'bg-purple-100 text-purple-700', 'bg-amber-100 text-amber-700',
  'bg-rose-100 text-rose-700', 'bg-lime-100 text-lime-700', 'bg-green-100 text-green-700',
  'bg-orange-100 text-orange-700', 'bg-emerald-100 text-emerald-700',
];
export function avatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
export function initials(name: string | null | undefined): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts[1]?.[0] || parts[0][1] || '')).toUpperCase();
}
export function Avatar({ name, size = 'md' }: { name: string | null | undefined; size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'h-6 w-6 text-[10px]' : 'h-8 w-8 text-xs';
  return <span aria-hidden className={`inline-flex ${cls} shrink-0 items-center justify-center rounded-full font-bold ${avatarColor(name || '?')}`}>{initials(name)}</span>;
}

/* ─────────────────────── Progress segments ─────────────────────── */

/** X-of-N green segments — approval progress at a glance (mock "2/4"). */
export function ProgressSegments({ done, total }: { done: number; total: number }) {
  const n = Math.max(1, total);
  return (
    <span className="inline-flex items-center gap-1" title={`${done} of ${n} approvals done`}>
      {Array.from({ length: n }).map((_, i) => (
        <span key={i} className={`h-1.5 w-4 rounded-full ${i < done ? 'bg-emerald-500' : 'bg-emerald-100'}`} />
      ))}
      <span className="ml-1 text-xs font-bold tabular-nums text-slate-700">{done}/{n}</span>
    </span>
  );
}

/* ────────────────────── Priority / status helpers ────────────────────── */

export function priorityDot(priority: string): { cls: string; label: string } {
  const p = String(priority || '').toLowerCase();
  if (p === 'high' || p === 'critical') return { cls: 'bg-red-500', label: 'High' };
  if (p === 'medium') return { cls: 'bg-amber-500', label: 'Medium' };
  if (p === 'low') return { cls: 'bg-slate-400', label: 'Low' };
  return { cls: 'bg-slate-300', label: p || '—' };
}

export const STATUS_PILL: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600',
  pending: 'bg-amber-100 text-amber-700',
  hr_approved: 'bg-green-100 text-green-700',
  tier_approved: 'bg-green-100 text-green-700',
  budget_approved: 'bg-emerald-100 text-emerald-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-700',
  returned: 'bg-orange-100 text-orange-700',
  on_hold: 'bg-amber-100 text-amber-700',
  open: 'bg-emerald-100 text-emerald-700',
  closed: 'bg-slate-100 text-slate-600',
  filled: 'bg-slate-100 text-slate-600',
};
export function StatusPill({ status, label }: { status: string; label: string }) {
  const tier = /^tier_\d+_approved$/.test(status) ? 'tier_approved' : status;
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_PILL[tier] || STATUS_PILL.draft}`}>{label}</span>;
}

/* ─────────────────────── Guide tips (3 columns) ─────────────────────── */

export interface GuideTipDef { title: string; body: React.ReactNode }

/** The mint 3-column tip cards from the mock. Pure presentational. */
export function OpsGuideTips({ tips }: { tips: GuideTipDef[] }) {
  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-3" aria-label="Guide tips">
      {tips.map((t, i) => (
        <div key={i} className="flex items-start gap-2 rounded-lg border border-green-100 bg-green-50/70 px-3 py-2.5">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-green-600 text-white">
            {i === 0 ? <FiZap className="h-3 w-3" /> : i === 1 ? <FiInfo className="h-3 w-3" /> : <FiList className="h-3 w-3" />}
          </span>
          <p className="text-xs leading-5 text-green-900">
            <span className="font-bold">{t.title}</span>{' '}
            <span className="text-green-800">{t.body}</span>
          </p>
        </div>
      ))}
    </div>
  );
}

/* ───────────────── Contextual next-step guide strip ───────────────── */

export interface NextStepGuide {
  /** Short headline, e.g. "Your approval is required — HR Review". */
  headline: string;
  /** What this means for the user right now. */
  detail: string;
  /** Optional list of concrete next actions. */
  steps?: string[];
  tone?: 'action' | 'waiting' | 'info' | 'alert';
}

/**
 * The step-by-step user guide bar. Appears on every console tab and adapts to
 * the SELECTED item's state — it always tells the user what can be done next.
 */
export function NextStepGuideBar({ guide }: { guide: NextStepGuide | null }) {
  if (!guide) return null;
  const tone = guide.tone || 'info';
  const tones: Record<string, string> = {
    action: 'border-green-300 bg-green-50',
    waiting: 'border-green-200 bg-green-50',
    info: 'border-slate-200 bg-slate-50',
    alert: 'border-orange-300 bg-orange-50',
  };
  const iconCls: Record<string, string> = {
    action: 'bg-green-600',
    waiting: 'bg-green-500',
    info: 'bg-slate-500',
    alert: 'bg-orange-500',
  };
  return (
    <div className={`flex flex-col gap-2 rounded-lg border px-3 py-2.5 sm:flex-row sm:items-start ${tones[tone]}`} aria-live="polite">
      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white ${iconCls[tone]}`}><FiNavigation className="h-3.5 w-3.5" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-slate-900">{guide.headline}</p>
        <p className="mt-0.5 text-xs leading-5 text-slate-600">{guide.detail}</p>
        {guide.steps && guide.steps.length > 0 && (
          <ol className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            {guide.steps.map((s, i) => (
              <li key={i} className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white text-[10px] font-bold text-slate-500 ring-1 ring-slate-200">{i + 1}</span>
                {s}
                {i < guide.steps!.length - 1 && <FiArrowRight className="h-3 w-3 text-slate-300" aria-hidden />}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────── Live Activity feed ─────────────────────── */

export interface AuditFeedItem { id: string; title: string; actor: string | null; at: string }

/**
 * Right-hand "Live Activity / AUDIT STREAM" panel. Falls back to a quiet
 * empty state when the audit API is not accessible for the user's role.
 */
export function LiveActivityFeed({ items, loading, scopeLabel }: { items: AuditFeedItem[]; loading?: boolean; scopeLabel: string }) {
  return (
    <aside aria-label="Live activity" className="flex w-full shrink-0 flex-col rounded-xl border border-green-100 bg-white shadow-sm lg:w-[300px]">
      <div className="flex items-center justify-between border-b border-emerald-50 px-3 py-2.5">
        <span className="flex items-center gap-1.5 text-sm font-bold text-slate-900"><FiActivity className="h-4 w-4 text-emerald-600" />Live Activity</span>
        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold tracking-wide text-emerald-700">AUDIT STREAM</span>
      </div>
      <div className="max-h-[420px] min-h-[120px] flex-1 space-y-1 overflow-y-auto p-2.5 lg:max-h-[calc(100vh-230px)]">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />)
        ) : items.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-slate-400">No recorded activity yet — actions appear here the moment they happen.</p>
        ) : (
          items.map((it) => (
            <div key={it.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-emerald-50/50">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
              <div className="min-w-0">
                <p className="break-words text-xs font-bold leading-4 text-slate-800">{it.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{it.actor || 'System'} · {it.at}</p>
              </div>
            </div>
          ))
        )}
      </div>
      <div className="rounded-b-xl bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-800">Showing audit trail for {scopeLabel}</div>
    </aside>
  );
}

/* ───────────────────── Audit feed fetching helper ───────────────────── */

/**
 * Normalize an /api/audit row into a feed item. The audit API is restricted
 * to HR/Admin roles — callers pass `roleOk=false` to skip fetching entirely
 * for other roles (the feed then stays empty instead of erroring).
 */
export function auditRowToFeedItem(row: { id?: string | number; createdAt?: string; label?: string; details?: string; action?: string; actorName?: string | null; user?: { name?: string; email?: string } | null }): AuditFeedItem {
  const when = row.createdAt ? new Date(row.createdAt) : null;
  const at = when ? when.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const actor = row.user?.name || row.actorName || null;
  return { id: String(row.id), title: String(row.label || row.details || row.action || 'Event'), actor, at };
}
