'use client';

/**
 * PREBOARDING DASHBOARD (Tab 1).
 *
 * Row 1: HR's six KPI cards — Hired · BGV In Process · BGV Passed · BGV Failed ·
 *        Full Access · Not Full Access (click → jumps to the matching tab).
 * Row 2: pipeline funnel (clickable → jumps to the matching tab).
 * Row 3: Needs Your Action — only candidates waiting on HR right now.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  FiUserCheck, FiShield, FiShieldOff, FiXCircle, FiUnlock, FiLock,
  FiFileText, FiAlertTriangle, FiUserPlus, FiArrowRight, FiSettings, FiMail,
} from 'react-icons/fi';
import { PbRow, UnifiedResponse, getAuthHeaders, fmtDate, StepTracker, Avatar, KpiCard, FunnelBar, Card, CardHead, Pill, EmptyState } from '@/components/preboarding/pb-ui';

const CARD_META: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; tone: string; go: string }> = {
  hired: { label: 'Hired', icon: FiUserCheck, tone: 'bg-indigo-50 text-indigo-600', go: '/preboarding/employee' },
  bgvInProcess: { label: 'BGV In Process', icon: FiShield, tone: 'bg-sky-50 text-sky-600', go: '/preboarding/bgv' },
  bgvPassed: { label: 'BGV Passed', icon: FiShieldOff, tone: 'bg-emerald-50 text-emerald-600', go: '/preboarding/bgv' },
  bgvFailed: { label: 'BGV Failed', icon: FiXCircle, tone: 'bg-rose-50 text-rose-600', go: '/preboarding/bgv' },
  fullAccess: { label: 'Full Access', icon: FiUnlock, tone: 'bg-emerald-50 text-emerald-600', go: '/preboarding/employee' },
  notFullAccess: { label: 'Not Full Access', icon: FiLock, tone: 'bg-amber-50 text-amber-600', go: '/preboarding/employee' },
};

const FUNNEL: Array<{ count: keyof UnifiedResponse['counts']; label: string; href: string; color: string }> = [
  { count: 'toInvite', label: 'To Invite', href: '/preboarding/invitation', color: 'bg-slate-400' },
  { count: 'awaitingCandidate', label: 'Awaiting Candidate', href: '/preboarding/invitation', color: 'bg-sky-500' },
  { count: 'pendingReview', label: 'Pending Review', href: '/preboarding/documents', color: 'bg-violet-500' },
  { count: 'bgvToInitiate', label: 'BGV To Initiate', href: '/preboarding/bgv', color: 'bg-amber-500' },
  { count: 'employeeToCreate', label: 'Employee To Create', href: '/preboarding/employee', color: 'bg-indigo-500' },
  { count: 'hired', label: 'Hired', href: '/preboarding/employee', color: 'bg-emerald-500' },
];

export default function PreboardingDashboardPage() {
  const [data, setData] = useState<UnifiedResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/preboarding/brd/unified', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load');
      setData(json);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load preboarding data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const counts = (data?.counts || {}) as Record<string, number>;
  const total = data?.total ?? 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight text-slate-900">Preboarding Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">One simple process: Send Invitation → Review Documents → Initiate BGV → Create Employee</p>
        </div>
        <button
          onClick={load}
          className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-indigo-300 hover:text-indigo-700"
        >
          Refresh
        </button>
      </div>

      {/* Hero strip — colorful welcome with 3D illustration */}
      <div className="relative overflow-hidden rounded-xl border border-indigo-100 bg-gradient-to-r from-indigo-50 via-violet-50 to-amber-50 px-6 py-5">
        <div className="flex items-center justify-between gap-6">
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight text-slate-900">Welcome your new joiners</h2>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-slate-600">
              Every offer-accepted candidate lands here — send their invitation, review documents,
              run the background check and create their employee login. One simple journey.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-100"><FiMail className="h-3 w-3" /> Invite</span>
              <FiArrowRight className="h-3 w-3 text-slate-300" />
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-[11px] font-semibold text-violet-700 ring-1 ring-violet-100"><FiFileText className="h-3 w-3" /> Review</span>
              <FiArrowRight className="h-3 w-3 text-slate-300" />
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-100"><FiShield className="h-3 w-3" /> Verify</span>
              <FiArrowRight className="h-3 w-3 text-slate-300" />
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-100"><FiUserPlus className="h-3 w-3" /> Onboard</span>
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/preboarding/hero.png" alt="HR team welcoming a new joiner" draggable={false} className="hidden h-32 w-auto shrink-0 select-none object-contain drop-shadow-sm sm:block" />
        </div>
      </div>

      <StepTracker />

      {/* Row 1 — HR's six KPI cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {Object.entries(CARD_META).map(([key, meta]) => (
          <KpiCard
            key={key}
            label={meta.label}
            value={loading ? '…' : (counts[key] ?? 0)}
            icon={meta.icon}
            tone={meta.tone}
            onClick={() => window.location.assign(meta.go)}
          />
        ))}
      </div>

      {/* Row 2 — pipeline funnel */}
      <Card>
        <CardHead
          title="Pipeline"
          sub={`Where all ${total} candidate${total === 1 ? '' : 's'} currently stand — click a step to open its tab`}
        />
        <div className="space-y-2.5 px-5 py-4">
          {loading
            ? <div className="py-6 text-center text-sm text-slate-400">Loading…</div>
            : FUNNEL.map(f => (
              <FunnelBar key={f.label} label={f.label} count={counts[f.count] ?? 0} total={total} href={f.href} color={f.color} />
            ))}
        </div>
      </Card>

      {/* Row 3 — needs your action */}
      <Card>
        <CardHead
          title="Needs Your Action"
          sub="Only candidates waiting on HR right now"
          right={<Link href="/preboarding/reports" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700">Full report <FiArrowRight className="h-3 w-3" /></Link>}
        />
        {loading ? (
          <div className="px-5 py-10 text-center text-sm text-slate-400">Loading…</div>
        ) : !data?.needsAction?.length ? (
          <EmptyState icon={FiUserPlus} title="Nothing waiting on HR" text="Every candidate is either with the candidate or completed." />
        ) : (
          <ul className="divide-y divide-slate-50">
            {data.needsAction.map((n, i) => (
              <li key={`${n.id}-${i}`} className="flex flex-wrap items-center gap-3 px-5 py-3.5 transition hover:bg-slate-50/60">
                <Avatar name={n.candidateName} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-slate-800">
                    {n.candidateName}
                    {n.preboardingId && <span className="ml-2 text-[11px] font-normal text-slate-400">{n.preboardingId}</span>}
                  </div>
                  <div className="truncate text-xs text-slate-500">{n.action} · {n.detail}</div>
                </div>
                <Pill tone="pending_review">{n.tab === 'documents' ? 'Documents' : n.tab === 'bgv' ? 'BGV' : 'Employee'}</Pill>
                <Link
                  href={n.tab === 'documents' ? '/preboarding/documents' : n.tab === 'bgv' ? '/preboarding/bgv' : '/preboarding/employee'}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700"
                >
                  Open <FiArrowRight className="h-3 w-3" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Quick links */}
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/preboarding/reports" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-indigo-300 hover:text-indigo-700">
          <FiFileText className="h-3.5 w-3.5" /> Reports
        </Link>
        <Link href="/preboarding/settings" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-indigo-300 hover:text-indigo-700">
          <FiSettings className="h-3.5 w-3.5" /> Settings
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700">
          <FiAlertTriangle className="h-3.5 w-3.5" /> Full Access = hired + BGV passed
        </span>
        {(data?.rows?.length ?? 0) > 0 && (
          <span className="ml-auto text-[11px] font-medium text-slate-400">
            {total} candidate{total === 1 ? '' : 's'} · Last updated {fmtDate(new Date().toISOString(), true)}
          </span>
        )}
      </div>
    </div>
  );
}
