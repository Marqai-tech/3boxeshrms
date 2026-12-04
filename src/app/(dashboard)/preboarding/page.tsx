'use client';

/**
 * PREBOARDING DASHBOARD (Tab 1) — simplified module, indigo theme.
 *
 * Row 1: HR's six cards — Hired · BGV In Process · BGV Passed · BGV Failed ·
 *        Full Access · Not Full Access.
 * Row 2: pipeline steps (clickable → jumps to the matching tab).
 * Row 3: Needs Your Action — only candidates waiting on HR right now.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  FiUserCheck, FiShield, FiShieldOff, FiXCircle, FiUnlock, FiLock,
  FiMail, FiClock, FiFileText, FiAlertTriangle, FiUserPlus, FiArrowRight,
} from 'react-icons/fi';
import { PbRow, UnifiedResponse, getAuthHeaders, fmtDate, StepTracker, Avatar } from '@/components/preboarding/pb-ui';

const CARD_META: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  hired: { label: 'Hired', icon: FiUserCheck, tone: 'text-emerald-600 bg-emerald-50' },
  bgvInProcess: { label: 'BGV In Process', icon: FiClock, tone: 'text-blue-600 bg-blue-50' },
  bgvPassed: { label: 'BGV Passed', icon: FiShield, tone: 'text-indigo-600 bg-indigo-50' },
  bgvFailed: { label: 'BGV Failed', icon: FiShieldOff, tone: 'text-rose-600 bg-rose-50' },
  fullAccess: { label: 'Full Access', icon: FiUnlock, tone: 'text-indigo-600 bg-indigo-100' },
  notFullAccess: { label: 'Not Full Access', icon: FiLock, tone: 'text-amber-600 bg-amber-50' },
};

const PIPELINE_CARDS: Array<{ count: keyof UnifiedResponse['counts']; label: string; href: string; hint: string }> = [
  { count: 'toInvite', label: 'To Invite', href: '/preboarding/invitation', hint: 'Offer accepted — send the portal invitation' },
  { count: 'awaitingCandidate', label: 'Awaiting Candidate', href: '/preboarding/invitation', hint: 'Invitation sent — waiting for documents & profile' },
  { count: 'pendingReview', label: 'Pending Review', href: '/preboarding/documents', hint: 'Submitted — HR must review documents' },
  { count: 'bgvToInitiate', label: 'BGV To Initiate', href: '/preboarding/bgv', hint: 'All documents approved — start BGV' },
  { count: 'employeeToCreate', label: 'Employee To Create', href: '/preboarding/employee', hint: 'BGV started — create the employee' },
  { count: 'hired', label: 'Hired', href: '/preboarding/employee', hint: 'Employee created with HRMS login' },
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-indigo-500 px-5 py-5 text-white shadow">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Preboarding Dashboard</h1>
            <p className="mt-1 text-sm text-indigo-100">
              One simple process: Send Invitation → Review Documents → Initiate BGV → Create Employee
            </p>
          </div>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25"
          >
            Refresh
          </button>
        </div>
      </div>

      <StepTracker />

      {/* Row 1 — HR's six cards */}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-slate-700">Hired & BGV Status</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Object.entries(CARD_META).map(([key, meta]) => (
            <div key={key} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className={`mb-2 inline-flex rounded-lg p-2 ${meta.tone}`}>
                <meta.icon className="h-4 w-4" />
              </div>
              <div className="text-2xl font-bold text-slate-800">{counts[key] ?? 0}</div>
              <div className="mt-0.5 text-xs font-medium text-slate-500">{meta.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Row 2 — pipeline */}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-slate-700">Pipeline — click a step to open its tab</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {PIPELINE_CARDS.map(c => (
            <Link
              key={c.label}
              href={c.href}
              className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-indigo-300 hover:shadow"
              title={c.hint}
            >
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-indigo-600">{counts[c.count] ?? 0}</span>
                <FiArrowRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-indigo-400" />
              </div>
              <div className="mt-1 text-xs font-semibold text-slate-700">{c.label}</div>
              <div className="mt-0.5 line-clamp-2 text-[11px] leading-tight text-slate-400">{c.hint}</div>
            </Link>
          ))}
        </div>
      </div>

      {/* Row 3 — needs your action */}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-slate-700">Needs Your Action</h2>
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-400">Loading…</div>
          ) : !data?.needsAction?.length ? (
            <div className="p-8 text-center">
              <FiUserPlus className="mx-auto mb-2 h-6 w-6 text-indigo-300" />
              <p className="text-sm font-medium text-slate-600">Nothing waiting on HR</p>
              <p className="mt-1 text-xs text-slate-400">Every candidate is either with the candidate or completed.</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.needsAction.map((n, i) => (
                <li key={`${n.id}-${i}`} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Avatar name={n.candidateName} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-slate-800">
                      {n.candidateName}
                      {n.preboardingId && <span className="ml-2 text-xs font-normal text-slate-400">{n.preboardingId}</span>}
                    </div>
                    <div className="truncate text-xs text-slate-500">{n.action} · {n.detail}</div>
                  </div>
                  <Link
                    href={n.tab === 'documents' ? '/preboarding/documents' : n.tab === 'bgv' ? '/preboarding/bgv' : '/preboarding/employee'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Open {n.tab === 'documents' ? 'Documents' : n.tab === 'bgv' ? 'BGV' : 'Employee'} <FiArrowRight className="h-3 w-3" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Quick links */}
      <div className="flex flex-wrap gap-2 text-xs">
        <Link href="/preboarding/reports" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600">
          <FiFileText className="h-3.5 w-3.5" /> Reports
        </Link>
        <Link href="/preboarding/settings" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600">
          <FiMail className="h-3.5 w-3.5" /> Settings
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-2 font-medium text-indigo-700">
          <FiAlertTriangle className="h-3.5 w-3.5" /> Full Access = hired + BGV passed
        </span>
        {data?.rows?.[0] && (
          <span className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-500">
            Last updated: {fmtDate(new Date().toISOString(), true)}
          </span>
        )}
      </div>
    </div>
  );
}
