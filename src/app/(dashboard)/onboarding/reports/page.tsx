'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiFileText, FiRefreshCw, FiCheckCircle, FiClock, FiAlertTriangle, FiTrendingUp, FiUsers, FiShield, FiLock } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';

const HR_ROLES = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];

type ReportsShape = {
  summary: {
    totalOnboarding: number;
    inProgress: number;
    completed: number;
    overdue: number;
    completionRate: number;
    avgDaysToComplete: number;
    bgvPending: number;
    assetsPending: number;
    trainingPending: number;
    policyPending: number;
    financePending: number;
  };
  byDepartment: Array<{ department: string; total: number; completed: number; overdue: number }>;
  byOwnerRole: Array<{ ownerRole: string; total: number; completed: number; overdue: number }>;
  overdueTasks: Array<{ id: string; task: string; employeeName: string; dueDate: string; daysOverdue: number }>;
  joiningTrend: Array<{ month: string; joined: number }>;
  reconciliation: { employeesWithOpenTasks: number; employeesCompletedNoClosure: number; closuresClosed: number; closureMismatches: number };
};

const REPORT_TYPES = [
  { key: 'summary', label: 'Onboarding Summary', icon: FiFileText, blurb: 'Summary of onboarding activities and new hire progress.' },
  { key: 'tasks', label: 'Task Completion', icon: FiCheckCircle, blurb: 'Onboarding task completion rates and details.' },
  { key: 'ttp', label: 'Time to Productivity', icon: FiTrendingUp, blurb: 'Time-to-productivity metrics and trends.' },
] as const;

function getAuthHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const token = localStorage.getItem('tb_token');
  return token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

function StatCard({ label, value, tone = 'green', icon }: { label: string; value: string | number; tone?: 'green' | 'amber' | 'red' | 'slate'; icon?: React.ReactNode }) {
  const tones: Record<string, string> = {
    green: 'bg-green-50 text-green-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-red-700',
    slate: 'bg-slate-100 text-slate-600',
  };
  return (
    <div className="thb-card p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-thb-text-muted uppercase tracking-wide">{label}</p>
        {icon ? <span className={`p-1.5 rounded-lg ${tones[tone]}`}>{icon}</span> : null}
      </div>
      <p className="mt-2 text-2xl font-bold text-thb-text-primary">{value}</p>
    </div>
  );
}

function BarRow({ label, total, completed, overdue }: { label: string; total: number; completed: number; overdue: number }) {
  const max = Math.max(total, 1);
  const pct = (n: number) => `${Math.round((n / max) * 100)}%`;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-thb-text-primary">{label || 'Unassigned'}</span>
        <span className="text-thb-text-muted">
          {completed}/{total} completed{overdue > 0 ? ` · ${overdue} overdue` : ''}
        </span>
      </div>
      <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden flex">
        <div className="h-full bg-green-500" style={{ width: pct(completed) }} />
        <div className="h-full bg-red-400" style={{ width: pct(Math.min(overdue, total - completed)) }} />
      </div>
    </div>
  );
}

export default function OnboardingReportsPage() {
  const { user } = useAuthStore();
  const isHr = HR_ROLES.includes(user?.role || '');
  const [reportType, setReportType] = useState<'summary' | 'tasks' | 'ttp'>('summary');
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [data, setData] = useState<ReportsShape | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setDenied(false);
    try {
      const res = await fetch('/api/onboarding/reports', { headers: getAuthHeaders() });
      const json = await res.json();
      if (res.ok) {
        setData(json);
      } else if (res.status === 403) {
        setDenied(true);
      } else {
        toast.error(json?.error || 'Failed to load reports');
      }
    } catch {
      toast.error('Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.role) load();
  }, [load, user?.role]);

  const maxTrend = useMemo(() => Math.max(1, ...(data?.joiningTrend || []).map((t) => t.joined)), [data]);

  const monthLabel = (m: string) => {
    // m like 2026-03
    const [y, mm] = m.split('-');
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${names[parseInt(mm) - 1]} ${y?.slice(2)}`;
  };

  if (!isHr) {
    return (
      <div className="thb-card p-10 flex flex-col items-center justify-center text-center gap-3">
        <FiLock className="w-10 h-10 text-slate-400" />
        <p className="font-semibold text-thb-text-primary">Permission denied</p>
        <p className="text-sm text-thb-text-muted">Onboarding reports are restricted to HR administrators.</p>
      </div>
    );
  }

  const activeType = REPORT_TYPES.find((r) => r.key === reportType)!;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-green-50 text-green-600">
            <FiFileText className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-thb-text-primary">Onboarding Reports</h1>
            <p className="text-sm text-thb-text-secondary">Track onboarding progress and effectiveness</p>
          </div>
        </div>
        <button
          onClick={load}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors"
        >
          <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Report type selector */}
      <div className="flex flex-wrap gap-2">
        {REPORT_TYPES.map((r) => (
          <button
            key={r.key}
            onClick={() => setReportType(r.key)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              reportType === r.key
                ? 'bg-green-600 text-white shadow-sm'
                : 'border border-thb-border text-thb-text-secondary hover:bg-slate-50'
            }`}
          >
            <r.icon className="w-4 h-4" />
            {r.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="thb-card p-10 flex items-center justify-center">
          <FiRefreshCw className="w-6 h-6 animate-spin text-green-500" />
        </div>
      ) : denied ? (
        <div className="thb-card p-10 flex flex-col items-center justify-center text-center gap-3">
          <FiShield className="w-10 h-10 text-slate-400" />
          <p className="font-semibold text-thb-text-primary">No access to onboarding analytics</p>
          <p className="text-sm text-thb-text-muted">Ask an HR administrator to review your permissions.</p>
        </div>
      ) : !data ? (
        <div className="thb-card p-10 text-center text-sm text-thb-text-muted">No report data available.</div>
      ) : (
        <div className="space-y-6">
          <p className="text-sm text-thb-text-secondary">{activeType.blurb}</p>

          {reportType === 'summary' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
                <StatCard label="Total Onboardings" value={data.summary.totalOnboarding} icon={<FiUsers className="w-4 h-4" />} />
                <StatCard label="In Progress" value={data.summary.inProgress} tone="amber" icon={<FiClock className="w-4 h-4" />} />
                <StatCard label="Completed" value={data.summary.completed} icon={<FiCheckCircle className="w-4 h-4" />} />
                <StatCard label="Overdue Employees" value={data.summary.overdue} tone="red" icon={<FiAlertTriangle className="w-4 h-4" />} />
                <StatCard label="Completion Rate" value={`${data.summary.completionRate}%`} />
                <StatCard label="Avg Days to Complete" value={data.summary.avgDaysToComplete} tone="slate" />
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatCard label="BGV Pending" value={data.summary.bgvPending} tone="amber" />
                <StatCard label="IT Setup Pending" value={data.summary.assetsPending} tone="amber" />
                <StatCard label="Training Pending" value={data.summary.trainingPending} tone="amber" />
                <StatCard label="Policy Pending" value={data.summary.policyPending} tone="amber" />
              </div>

              <div className="thb-card p-6">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Department-wise Onboarding</h3>
                {data.byDepartment.length === 0 ? (
                  <p className="text-sm text-thb-text-muted">No onboarding activity yet.</p>
                ) : (
                  <div className="space-y-4">
                    {data.byDepartment.map((d) => (
                      <BarRow key={d.department} label={d.department} total={d.total} completed={d.completed} overdue={d.overdue} />
                    ))}
                  </div>
                )}
              </div>

              <div className="thb-card p-6">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Joining Trend (last 6 months)</h3>
                <div className="flex items-end gap-4 h-40">
                  {data.joiningTrend.map((t) => (
                    <div key={t.month} className="flex-1 flex flex-col items-center gap-1">
                      <span className="text-xs font-semibold text-thb-text-primary">{t.joined}</span>
                      <div
                        className="w-full max-w-14 rounded-t-md bg-green-500/80"
                        style={{ height: `${Math.max(4, (t.joined / maxTrend) * 100)}%` }}
                      />
                      <span className="text-[11px] text-thb-text-muted">{monthLabel(t.month)}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="thb-card p-6">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-3">Reconciliation &amp; Data Health</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <StatCard label="Employees With Open Tasks" value={data.reconciliation.employeesWithOpenTasks} tone="amber" />
                  <StatCard label="Completed, No Closure" value={data.reconciliation.employeesCompletedNoClosure} tone="red" />
                  <StatCard label="Closures Closed" value={data.reconciliation.closuresClosed} />
                  <StatCard label="Closure Mismatches" value={data.reconciliation.closureMismatches} tone={data.reconciliation.closureMismatches > 0 ? 'red' : 'green'} />
                </div>
                <p className="mt-3 text-xs text-thb-text-muted">
                  Mismatches list employees whose checklist is complete but the onboarding closure was never authorized.
                </p>
              </div>
            </>
          )}

          {reportType === 'tasks' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatCard label="IT Setup Pending" value={data.summary.assetsPending} tone="amber" />
                <StatCard label="Training Pending" value={data.summary.trainingPending} tone="amber" />
                <StatCard label="Policy Pending" value={data.summary.policyPending} tone="amber" />
                <StatCard label="Payroll Pending" value={data.summary.financePending} tone="amber" />
              </div>

              <div className="thb-card p-6">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Completion by Owner Role</h3>
                {data.byOwnerRole.length === 0 ? (
                  <p className="text-sm text-thb-text-muted">No tasks assigned yet.</p>
                ) : (
                  <div className="space-y-4">
                    {data.byOwnerRole.map((r) => (
                      <BarRow key={r.ownerRole || 'none'} label={r.ownerRole || 'Unassigned owner'} total={r.total} completed={r.completed} overdue={r.overdue} />
                    ))}
                  </div>
                )}
              </div>

              <div className="thb-card p-6">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">Overdue Tasks (top {data.overdueTasks.length})</h3>
                {data.overdueTasks.length === 0 ? (
                  <div className="flex items-center gap-2 text-sm text-green-700">
                    <FiCheckCircle className="w-4 h-4" /> No overdue onboarding tasks — great!
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase tracking-wide text-thb-text-muted border-b border-thb-border">
                          <th className="pb-2 pr-4">Task</th>
                          <th className="pb-2 pr-4">Employee</th>
                          <th className="pb-2 pr-4">Due</th>
                          <th className="pb-2">Days Overdue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.overdueTasks.map((t) => (
                          <tr key={t.id} className="border-b border-thb-border/60 last:border-0">
                            <td className="py-2 pr-4 font-medium text-thb-text-primary">{t.task}</td>
                            <td className="py-2 pr-4 text-thb-text-secondary">{t.employeeName}</td>
                            <td className="py-2 pr-4 text-thb-text-secondary">{t.dueDate ? new Date(t.dueDate).toLocaleDateString('en-IN') : '—'}</td>
                            <td className="py-2">
                              <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold">{t.daysOverdue}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {reportType === 'ttp' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatCard label="Avg Days to Complete" value={data.summary.avgDaysToComplete} tone="slate" />
                <StatCard label="Completion Rate" value={`${data.summary.completionRate}%`} />
                <StatCard label="Completed Onboardings" value={data.summary.completed} />
                <StatCard label="In Progress" value={data.summary.inProgress} tone="amber" />
              </div>

              <div className="thb-card p-6">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-4">New joiners per month (last 6 months)</h3>
                <div className="flex items-end gap-4 h-40">
                  {data.joiningTrend.map((t) => (
                    <div key={t.month} className="flex-1 flex flex-col items-center gap-1">
                      <span className="text-xs font-semibold text-thb-text-primary">{t.joined}</span>
                      <div
                        className="w-full max-w-14 rounded-t-md bg-emerald-500/80"
                        style={{ height: `${Math.max(4, (t.joined / maxTrend) * 100)}%` }}
                      />
                      <span className="text-[11px] text-thb-text-muted">{monthLabel(t.month)}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-thb-text-muted">
                  Time to productivity tracks the average duration from task creation to completion across all finished onboarding checklists.
                </p>
              </div>

              <div className="thb-card p-6">
                <h3 className="text-sm font-semibold text-thb-text-primary mb-3">Open items blocking productivity</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <StatCard label="IT Setup Pending" value={data.summary.assetsPending} tone="amber" />
                  <StatCard label="Training Pending" value={data.summary.trainingPending} tone="amber" />
                  <StatCard label="Policy Pending" value={data.summary.policyPending} tone="amber" />
                  <StatCard label="Overdue Employees" value={data.summary.overdue} tone="red" />
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
