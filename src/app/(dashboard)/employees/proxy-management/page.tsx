'use client';

/**
 * Proxy Management — /employees/proxy-management
 *
 * Unified page with a Leave / Attendance toggle:
 *
 *  • Leave tab — HR can create proxy delegations: when an approver is on
 *    leave or unavailable, their pending leave approvals are routed to a
 *    designated proxy. Fields: approver, proxy, date range, activation
 *    condition (always / on_leave / sla_timeout), SLA hours, leave-type
 *    scope, branch/dept/designation scope.
 *
 *  • Attendance tab — HR can see what fields and workflow configuration
 *    are required for each of the 4 attendance request types
 *    (Regularization, WFH, Hourly Permission, Gate Pass). Shows the
 *    approval levels, SLA windows, and rule constraints (submission
 *    window, caps, geo-fencing, QR, shift/grace, late-mark, overtime,
 *    gate-pass policy).
 */

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  FiUsers, FiCalendar, FiClock, FiPlus, FiTrash2, FiRefreshCw,
  FiCheck, FiX, FiAlertCircle, FiChevronRight, FiInfo, FiSettings,
  FiShield, FiMapPin, FiZap, FiBookOpen, FiGitBranch,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

// ─── Attendance request types (mirror lib/attendance-workflow.ts) ───
const ATTENDANCE_REQUEST_TYPES = [
  { key: 'REGULARIZATION', label: 'Attendance Regularization', icon: FiCheck, color: 'blue' },
  { key: 'WFH', label: 'Work From Home', icon: FiMapPin, color: 'violet' },
  { key: 'HOURLY_PERMISSION', label: 'Hourly Permission / Short Leave', icon: FiClock, color: 'amber' },
  { key: 'GATE_PASS', label: 'Gate Pass & OUT Request', icon: FiShield, color: 'rose' },
] as const;

const ACTOR_TYPES = [
  { value: 'reporting_manager', label: 'Reporting Manager' },
  { value: 'department_head', label: 'Department Head' },
  { value: 'hr_admin', label: 'HR Admin' },
  { value: 'project_manager', label: 'Project Manager' },
  { value: 'vp_director', label: 'VP / Director' },
];

export default function ProxyManagementPage() {
  const { user } = useAuthStore();
  const router = useRouter();
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const isAdmin = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(user?.role || '');
  const [activeTab, setActiveTab] = useState<'leave' | 'attendance'>('leave');

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="text-center">
          <FiShield className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm text-slate-500">Proxy management is available to HR/Admin roles only.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-xl bg-blue-50">
          <FiUsers className="w-5 h-5 text-blue-600" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Proxy Management</h1>
          <p className="text-sm text-slate-500">
            Configure proxy approvers for Leave and Attendance approval workflows.
          </p>
        </div>
      </div>

      {/* Toggle — Leave / Attendance */}
      <div className="flex gap-2 bg-slate-100 rounded-xl p-1 w-fit">
        <button
          onClick={() => setActiveTab('leave')}
          className={`px-5 py-2.5 rounded-lg text-sm font-bold transition-all flex items-center gap-2 ${
            activeTab === 'leave'
              ? 'bg-white text-blue-600 shadow-sm'
              : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <FiCalendar className="w-4 h-4" /> Leave
        </button>
        <button
          onClick={() => setActiveTab('attendance')}
          className={`px-5 py-2.5 rounded-lg text-sm font-bold transition-all flex items-center gap-2 ${
            activeTab === 'attendance'
              ? 'bg-white text-teal-600 shadow-sm'
              : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <FiClock className="w-4 h-4" /> Attendance
        </button>
      </div>

      {/* Tab content */}
      {activeTab === 'leave' && <LeaveProxyTab scopeQuery={scopeQuery} />}
      {activeTab === 'attendance' && <AttendanceProxyTab scopeQuery={scopeQuery} router={router} />}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   LEAVE PROXY TAB — create / view / delete proxy delegations
   ════════════════════════════════════════════════════════════════════ */
interface ProxyDelegation {
  id: string;
  approverId: string;
  proxyId: string;
  approverName: string;
  proxyName: string;
  startDate: string;
  endDate: string;
  activationCondition: string;
  slaHours: number;
  isEnabled: boolean;
  status: string;
}

function LeaveProxyTab({ scopeQuery }: { scopeQuery: () => string }) {
  const [delegations, setDelegations] = useState<ProxyDelegation[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  // Form state
  const [approverId, setApproverId] = useState('');
  const [proxyId, setProxyId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [activationCondition, setActivationCondition] = useState('always');
  const [slaHours, setSlaHours] = useState(24);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getAuthHeaders();
      const sq = scopeQuery();
      const sep = sq ? `&${sq}` : '';
      const [proxyRes, empRes] = await Promise.all([
        fetch(`/api/leave/proxy-delegations${sq ? `?${sq}` : ''}`, { headers }).catch(() => null),
        fetch(`/api/employees?limit=200&excludeManagement=0${sep}`, { headers }).catch(() => null),
      ]);
      if (proxyRes?.ok) {
        const d = await proxyRes.json();
        setDelegations(d.delegations || d.data || []);
      }
      if (empRes?.ok) {
        const d = await empRes.json();
        setEmployees(d.employees || d.data || []);
      }
    } catch { toast.error('Failed to load data'); }
    finally { setLoading(false); }
  }, [scopeQuery]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleSave = async () => {
    if (!approverId || !proxyId) { toast.error('Select both approver and proxy'); return; }
    if (approverId === proxyId) { toast.error('Approver and proxy cannot be the same person'); return; }
    if (!startDate || !endDate) { toast.error('Start and end dates are required'); return; }
    setSaving(true);
    try {
      const res = await fetch('/api/leave/proxy-delegations', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ approverId, proxyId, startDate, endDate, activationCondition, slaHours }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to create delegation');
      toast.success('Proxy delegation created');
      setShowForm(false);
      setApproverId(''); setProxyId(''); setStartDate(''); setEndDate('');
      fetchData();
    } catch (e: any) {
      toast.error(e.message || 'Failed');
    } finally { setSaving(false); }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this proxy delegation?')) return;
    try {
      const res = await fetch(`/api/leave/proxy-delegations?id=${id}`, { method: 'DELETE', headers: getAuthHeaders() });
      if (!res.ok) throw new Error('Failed');
      toast.success('Proxy delegation deleted');
      fetchData();
    } catch { toast.error('Failed to delete'); }
  };

  const handleToggle = async (id: string, currentEnabled: boolean) => {
    try {
      const res = await fetch('/api/leave/proxy-delegations', {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id, isEnabled: !currentEnabled }),
      });
      if (!res.ok) throw new Error('Failed');
      toast.success(`Proxy ${!currentEnabled ? 'enabled' : 'disabled'}`);
      fetchData();
    } catch { toast.error('Failed to toggle'); }
  };

  const empName = (id: string) => {
    const e = employees.find(e => e.id === id);
    return e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : 'Unknown';
  };

  const condLabel = (c: string) => ({
    always: 'Always Active',
    on_leave: 'When Approver On Leave',
    sla_timeout: 'On SLA Timeout',
  } as Record<string, string>)[c] || c;

  return (
    <div className="space-y-4">
      {/* Info banner */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-start gap-3">
        <FiInfo className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-semibold text-blue-900">Leave Proxy Delegation</p>
          <p className="text-xs text-blue-700 mt-0.5">
            When an approver is on leave or unavailable, their pending leave approvals are automatically routed
            to the designated proxy. Choose when the proxy activates: always, only when the approver is on approved
            leave, or when a pending request exceeds the SLA timeout.
          </p>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-slate-900">Active Delegations ({delegations.length})</h2>
        <div className="flex gap-2">
          <button onClick={fetchData} className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5">
            <FiRefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button onClick={() => setShowForm(!showForm)} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 flex items-center gap-1.5">
            <FiPlus className="w-4 h-4" /> {showForm ? 'Cancel' : 'Add Delegation'}
          </button>
        </div>
      </div>

      {/* Create form */}
      {showForm && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <h3 className="text-base font-bold text-slate-900">New Proxy Delegation</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Approver (original) *</label>
              <select value={approverId} onChange={e => setApproverId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20">
                <option value="">Select employee…</option>
                {employees.map(e => <option key={e.id} value={e.id}>{e.firstName} {e.lastName} — {e.employeeId}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Proxy (delegate) *</label>
              <select value={proxyId} onChange={e => setProxyId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20">
                <option value="">Select employee…</option>
                {employees.filter(e => e.id !== approverId).map(e => <option key={e.id} value={e.id}>{e.firstName} {e.lastName} — {e.employeeId}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Start Date *</label>
              <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">End Date *</label>
              <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} min={startDate} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Activation Condition</label>
              <select value={activationCondition} onChange={e => setActivationCondition(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20">
                <option value="always">Always Active</option>
                <option value="on_leave">When Approver On Leave</option>
                <option value="sla_timeout">On SLA Timeout</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">SLA Hours (for sla_timeout)</label>
              <input type="number" value={slaHours} onChange={e => setSlaHours(Number(e.target.value))} min={1} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
            <button onClick={handleSave} disabled={saving} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5">
              {saving ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiCheck className="w-4 h-4" />} Create Delegation
            </button>
          </div>
        </div>
      )}

      {/* Delegations list */}
      {loading ? (
        <div className="flex items-center justify-center py-12 text-slate-400"><FiRefreshCw className="w-6 h-6 animate-spin" /></div>
      ) : delegations.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center">
          <FiUsers className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm text-slate-500">No proxy delegations configured yet.</p>
          <p className="text-xs text-slate-400 mt-1">Click "Add Delegation" to create one.</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Approver</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Proxy</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Date Range</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Condition</th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-slate-500 uppercase tracking-wider">Enabled</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {delegations.map(d => (
                <tr key={d.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-semibold text-slate-800">{d.approverName || empName(d.approverId)}</td>
                  <td className="px-4 py-3 text-slate-700">{d.proxyName || empName(d.proxyId)}</td>
                  <td className="px-4 py-3 text-slate-500 text-xs">{d.startDate} → {d.endDate}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700">
                      {condLabel(d.activationCondition)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <button onClick={() => handleToggle(d.id, d.isEnabled)} className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${d.isEnabled ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${d.isEnabled ? 'translate-x-5' : 'translate-x-1'}`} />
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => handleDelete(d.id)} className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50" title="Delete">
                      <FiTrash2 className="w-4 h-4" />
                    </button>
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

/* ════════════════════════════════════════════════════════════════════
   ATTENDANCE PROXY TAB — show workflow config + required fields
   for each of the 4 attendance request types
   ════════════════════════════════════════════════════════════════════ */
function AttendanceProxyTab({ scopeQuery, router }: { scopeQuery: () => string; router: ReturnType<typeof useRouter> }) {
  const [configs, setConfigs] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [selectedType, setSelectedType] = useState<string>('REGULARIZATION');

  const fetchConfigs = useCallback(async () => {
    setLoading(true);
    try {
      const headers = getAuthHeaders();
      const sq = scopeQuery();
      // Fetch the attendance workflow config for all request types
      const res = await fetch(`/api/attendance/workflow-config${sq ? `?${sq}` : ''}`, { headers }).catch(() => null);
      if (res?.ok) {
        const d = await res.json();
        // The config might be keyed by request type
        setConfigs(d.configs || d.data || {});
      }
    } catch { /* non-fatal */ }
    finally { setLoading(false); }
  }, [scopeQuery]);

  useEffect(() => { fetchConfigs(); }, [fetchConfigs]);

  const selectedConfig = configs[selectedType];
  const levels = selectedConfig?.levels || [];
  const rules = selectedConfig?.rules || {};

  return (
    <div className="space-y-4">
      {/* Info banner */}
      <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 flex items-start gap-3">
        <FiInfo className="w-5 h-5 text-teal-600 flex-shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-semibold text-teal-900">Attendance Approval Workflows</p>
          <p className="text-xs text-teal-700 mt-0.5">
            Attendance requests (Regularization, WFH, Hourly Permission, Gate Pass) use multi-level approval
            workflows with SLA windows and rule constraints. Click a request type below to see its configuration.
            To edit the workflow, navigate to Attendance → Approval Workflows.
          </p>
        </div>
      </div>

      {/* Request type selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {ATTENDANCE_REQUEST_TYPES.map(rt => {
          const Icon = rt.icon;
          const colorMap: Record<string, string> = {
            blue: 'border-blue-200 bg-blue-50 text-blue-700',
            violet: 'border-violet-200 bg-violet-50 text-violet-700',
            amber: 'border-amber-200 bg-amber-50 text-amber-700',
            rose: 'border-rose-200 bg-rose-50 text-rose-700',
          };
          const isActive = selectedType === rt.key;
          return (
            <button
              key={rt.key}
              onClick={() => setSelectedType(rt.key)}
              className={`p-4 rounded-xl border-2 text-left transition-all ${isActive ? colorMap[rt.color] + ' ring-2 ring-offset-1' : 'border-slate-200 bg-white hover:border-slate-300'}`}
            >
              <Icon className={`w-5 h-5 mb-2 ${isActive ? '' : 'text-slate-400'}`} />
              <p className={`text-xs font-bold ${isActive ? '' : 'text-slate-600'}`}>{rt.label}</p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                {configs[rt.key]?.levels?.length || 0} approval level(s)
              </p>
            </button>
          );
        })}
      </div>

      {/* Selected request type detail */}
      {loading ? (
        <div className="flex items-center justify-center py-12 text-slate-400"><FiRefreshCw className="w-6 h-6 animate-spin" /></div>
      ) : (
        <div className="space-y-4">
          {/* Approval levels */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
              <FiGitBranch className="w-4 h-4 text-slate-400" />
              <h3 className="text-sm font-bold text-slate-900">Approval Chain — {ATTENDANCE_REQUEST_TYPES.find(r => r.key === selectedType)?.label}</h3>
            </div>
            <div className="p-4">
              {levels.length === 0 ? (
                <div className="text-center py-6 text-sm text-slate-400">
                  <FiSettings className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                  No workflow configured yet. Click below to set up the approval chain.
                </div>
              ) : (
                <div className="space-y-2">
                  {levels.map((lvl: any, i: number) => (
                    <div key={i} className="flex items-center gap-3 p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="w-7 h-7 rounded-full bg-slate-200 text-slate-600 text-xs font-bold flex items-center justify-center">
                        {lvl.level}
                      </span>
                      <div className="flex-1">
                        <p className="text-sm font-semibold text-slate-800">
                          {ACTOR_TYPES.find(a => a.value === lvl.actorType)?.label || lvl.actorType}
                        </p>
                        <p className="text-xs text-slate-500">
                          SLA: {lvl.slaHours || 0}h {lvl.slaHours > 0 ? `· On SLA: ${lvl.onSla}` : ''}
                        </p>
                      </div>
                      {lvl.autoApproveIf && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                          <FiZap className="w-3 h-3 inline mr-0.5" /> Auto-approve
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <button
                onClick={() => router.push('/attendance/approval-workflows')}
                className="mt-3 w-full py-2.5 rounded-lg border border-teal-200 bg-teal-50 text-teal-700 text-sm font-semibold hover:bg-teal-100 flex items-center justify-center gap-1.5"
              >
                <FiSettings className="w-4 h-4" /> Configure Attendance Workflows →
              </button>
            </div>
          </div>

          {/* Required fields / rule constraints */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
              <FiBookOpen className="w-4 h-4 text-slate-400" />
              <h3 className="text-sm font-bold text-slate-900">Required Fields & Rule Constraints</h3>
            </div>
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              <RuleField label="Submission Window" value={rules.windowDays ? `${rules.windowDays} days` : 'No limit'} desc="How far back can an employee submit a request?" />
              <RuleField label="Monthly Cap" value={rules.monthlyCap ? `${rules.monthlyCap} / month` : 'Unlimited'} desc="Max requests per calendar month" />
              <RuleField label="Weekly Cap" value={rules.weeklyCap ? `${rules.weeklyCap} / week` : 'Unlimited'} desc="Max requests per week (WFH)" />
              <RuleField label="Over-Cap Action" value={rules.overCapAction || 'block'} desc="Block or route to HR review" />
              <RuleField label="Geo-Fencing" value={rules.geoFencingEnabled ? 'Enabled' : 'Disabled'} desc="Require punches inside allowed geo/IP" />
              <RuleField label="QR Verification" value={rules.requireQrVerification ? 'Required' : 'Not required'} desc="Gate pass must be scanned at turnstile" />
              <RuleField label="Shift Start" value={rules.shiftStartDefault || '09:30'} desc="Default shift start time" />
              <RuleField label="Shift End" value={rules.shiftEndDefault || '18:30'} desc="Default shift end time" />
              <RuleField label="Late Grace" value={`${rules.lateGraceMinutes || 0} min`} desc="Grace period before marking late" />
              <RuleField label="Early Grace" value={`${rules.earlyGraceMinutes || 0} min`} desc="Grace period before marking early departure" />
              <RuleField label="Late Allowance" value={`${rules.lateMarkAllowancePerMonth || 0} / month`} desc="Late marks allowed per month" />
              <RuleField label="Overtime Threshold" value={`${rules.overtimeThresholdMinutes || 0} min`} desc="Minutes after which overtime kicks in" />
              {selectedType === 'GATE_PASS' && (
                <>
                  <RuleField label="Gate Pass Cap" value={rules.gatePassMaxPerMonth ? `${rules.gatePassMaxPerMonth} / month` : 'Unlimited'} desc="Max gate passes per month" />
                  <RuleField label="Gate Pass Half Day" value={rules.gatePassHalfDayOnExceed ? 'Yes' : 'No'} desc="2nd gate pass = half day" />
                </>
              )}
              {selectedType === 'HOURLY_PERMISSION' && (
                <>
                  <RuleField label="Auto-Deduct Threshold" value={`${rules.autoDeductThresholdHours || 0} hrs`} desc="Cumulative hours before leave deduction" />
                  <RuleField label="Auto-Deduct Days" value={`${rules.autoDeductLeaveDays || 0} days`} desc="Leave days deducted when threshold exceeded" />
                </>
              )}
            </div>
          </div>

          {/* Navigate to attendance configuration */}
          <button
            onClick={() => router.push('/attendance/approval-workflows')}
            className="w-full py-3 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 flex items-center justify-center gap-2"
          >
            <FiSettings className="w-4 h-4" /> Go to Attendance Approval Workflows
            <FiChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ── Helper component for rule fields ── */
function RuleField({ label, value, desc }: { label: string; value: string; desc: string }) {
  return (
    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-slate-700">{label}</p>
        <span className="text-xs font-bold text-slate-900">{value}</span>
      </div>
      <p className="text-[10px] text-slate-400 mt-0.5">{desc}</p>
    </div>
  );
}
