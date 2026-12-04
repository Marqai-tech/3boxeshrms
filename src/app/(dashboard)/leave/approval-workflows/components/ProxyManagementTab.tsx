'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  FiPlus, FiRefreshCw, FiSave, FiX,
  FiUsers, FiCheckCircle, FiClock,
  FiEdit2, FiChevronRight,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import {
  getAuthHeaders,
  LeaveType,
  EmpOption,
} from './shared';

interface ProxyManagementTabProps {
  employees: EmpOption[];
  leaveTypes: LeaveType[];
  /** Register this tab's refresh handler with the parent so the page-level Refresh button can trigger it. */
  registerRefresh?: (fn: () => void) => void;
  /** Notify parent whenever this tab's loading state changes (drives the spin icon in the page header). */
  onLoadingChange?: (loading: boolean) => void;
}

export function ProxyManagementTab({ employees, leaveTypes, registerRefresh, onLoadingChange }: ProxyManagementTabProps) {
  // ─── Proxy Management state ───
  const [proxyDelegations, setProxyDelegations] = useState<any[]>([]);
  const [proxyLoading, setProxyLoading] = useState(false);
  const [proxySaving, setProxySaving] = useState(false);
  const [showProxyModal, setShowProxyModal] = useState(false);
  const [editingProxy, setEditingProxy] = useState<any | null>(null);
  const [proxyFilter, setProxyFilter] = useState<'all' | 'active' | 'scheduled' | 'disabled' | 'expired'>('all');
  // BUG_003/004: State for overdue leave requests + routing
  const [overdueRequests, setOverdueRequests] = useState<any[]>([]);
  const [selectedProxyForRoute, setSelectedProxyForRoute] = useState<string>('');

  const fetchProxyDelegations = useCallback(async () => {
    setProxyLoading(true);
    try {
      const res = await fetch('/api/leave/proxy-delegations', { headers: getAuthHeaders() });
      if (res.ok) {
        const d = await res.json();
        setProxyDelegations(d.data || []);
      }
    } catch { toast.error('Failed to load proxy delegations'); }
    finally { setProxyLoading(false); }
  }, []);

  useEffect(() => { fetchProxyDelegations(); }, [fetchProxyDelegations]);
  // BUG_003: Fetch overdue leave requests (pending > 24h) for the Awaiting Action panel
  useEffect(() => {
    const fetchOverdue = async () => {
      try {
        const res = await fetch('/api/leave?status=pending&limit=50', { headers: getAuthHeaders() });
        if (res.ok) {
          const d = await res.json();
          const reqs = d.leaveRequests || d.data || [];
          const now = Date.now();
          // Filter to requests waiting > 24 hours
          const overdue = reqs.filter((r: any) => {
            const created = new Date(r.createdAt || r.startDate).getTime();
            return (now - created) > 24 * 60 * 60 * 1000;
          }).map((r: any) => ({
            id: r.id,
            employeeName: r.employee ? `${r.employee.firstName} ${r.employee.lastName}`.trim() : 'Unknown',
            leaveTypeName: r.leaveType?.name || 'Leave',
            days: r.chargeableDays || 1,
            ticketCode: r.id?.slice(-6).toUpperCase(),
            approverName: r.employee?.reportingManager ? `${r.employee.reportingManager.firstName} ${r.employee.reportingManager.lastName}`.trim() : null,
            currentApproverEmployeeId: null,
            hoursWaiting: Math.floor((now - new Date(r.createdAt || r.startDate).getTime()) / (60 * 60 * 1000)),
          }));
          setOverdueRequests(overdue);
        }
      } catch {}
    };
    fetchOverdue();
  }, [proxyDelegations]);
  useEffect(() => { registerRefresh?.(fetchProxyDelegations); }, [fetchProxyDelegations, registerRefresh]);
  useEffect(() => { onLoadingChange?.(proxyLoading); }, [proxyLoading, onLoadingChange]);

  const saveProxy = async (data: any) => {
    setProxySaving(true);
    try {
      const method = editingProxy ? 'PUT' : 'POST';
      const body = editingProxy ? { ...data, id: editingProxy.id } : data;
      const res = await fetch('/api/leave/proxy-delegations', {
        method, headers: getAuthHeaders(), body: JSON.stringify(body),
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error || 'Failed to save'); }
      toast.success(editingProxy ? 'Proxy delegation updated' : 'Proxy delegation created');
      setShowProxyModal(false);
      setEditingProxy(null);
      fetchProxyDelegations();
    } catch (e: any) { toast.error(e.message || 'Failed to save'); }
    finally { setProxySaving(false); }
  };

  const deleteProxy = async (id: string) => {
    if (!confirm('Delete this proxy delegation?')) return;
    try {
      const res = await fetch(`/api/leave/proxy-delegations?id=${id}`, { method: 'DELETE', headers: getAuthHeaders() });
      if (!res.ok) throw new Error('Failed to delete');
      toast.success('Proxy delegation deleted');
      fetchProxyDelegations();
    } catch (e: any) { toast.error(e.message || 'Failed to delete'); }
  };

  const toggleProxyEnabled = async (proxy: any) => {
    try {
      const res = await fetch('/api/leave/proxy-delegations', {
        method: 'PUT', headers: getAuthHeaders(),
        body: JSON.stringify({ id: proxy.id, isEnabled: !proxy.isEnabled }),
      });
      if (!res.ok) throw new Error('Failed to toggle');
      fetchProxyDelegations();
    } catch (e: any) { toast.error(e.message || 'Failed to toggle'); }
  };

  // BUG_004: Route button implementation — routes a stuck request to the chosen proxy
  const routeRequest = async (leaveRequestId: string) => {
    if (!selectedProxyForRoute) { toast.error('Choose a proxy first'); return; }
    try {
      // Resolve the proxy's Employee → userId, then update currentApproverId
      const empRes = await fetch(`/api/employees/${selectedProxyForRoute}`, { headers: getAuthHeaders() });
      if (!empRes.ok) throw new Error('Could not find proxy employee');
      const empData = await empRes.json();
      const proxyUserId = empData.employee?.userId || empData.userId;
      if (!proxyUserId) throw new Error('Proxy has no user account');
      // Update the leave request's currentApproverId
      const res = await fetch(`/api/leave/${leaveRequestId}`, {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'route_to_proxy', currentApproverId: proxyUserId }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Failed to route'); }
      toast.success('Request routed to proxy — they have been notified');
      // Remove from overdue list
      setOverdueRequests(prev => prev.filter(r => r.id !== leaveRequestId));
      setSelectedProxyForRoute('');
    } catch (e: any) { toast.error(e.message || 'Failed to route request'); }
  };

  const filteredProxies = proxyDelegations.filter(p => {
    if (proxyFilter === 'all') return true;
    return p.status === proxyFilter;
  });

  return (
    <>
      <div className="grid grid-cols-12 gap-4">
        {/* Left: Proxy Delegations table */}
        <div className="col-span-12 lg:col-span-8">
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">Proxy Delegations</h2>
                <p className="text-sm text-slate-500 mt-0.5">Delegate approval authority when the original approver is unavailable or misses the escalation matrix.</p>
              </div>
              <button onClick={() => { setEditingProxy(null); setShowProxyModal(true); }} className="h-9 px-4 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 flex items-center gap-1.5">
                <FiPlus className="w-4 h-4" /> Assign Proxy
              </button>
            </div>
            {/* Filter tabs */}
            <div className="px-5 py-2 border-b border-slate-100 flex gap-1">
              {(['all', 'active', 'scheduled', 'disabled', 'expired'] as const).map(f => (
                <button key={f} onClick={() => setProxyFilter(f)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize ${proxyFilter === f ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-100'}`}>
                  {f}
                </button>
              ))}
            </div>
            {proxyLoading ? (
              <div className="flex items-center justify-center py-16"><FiRefreshCw className="w-8 h-8 animate-spin text-slate-300" /></div>
            ) : filteredProxies.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                <FiUsers className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                <p className="text-sm">No proxy delegations found. Click "Assign Proxy" to create one.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/50">
                      <th className="px-4 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">Approver → Proxy</th>
                      <th className="px-4 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">Scope</th>
                      <th className="px-4 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">Date Range</th>
                      <th className="px-4 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">Status</th>
                      <th className="px-4 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase">Permissions</th>
                      <th className="px-4 py-2.5 text-center text-[11px] font-bold text-slate-500 uppercase">Enabled</th>
                      <th className="px-4 py-2.5 text-right text-[11px] font-bold text-slate-500 uppercase">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProxies.map((p: any) => {
                      const statusColors: Record<string,string> = { active: 'bg-emerald-100 text-emerald-700', scheduled: 'bg-blue-100 text-blue-700', disabled: 'bg-slate-100 text-slate-500', expired: 'bg-amber-100 text-amber-700' };
                      const permList = Object.entries(p.permissions || {}).filter(([,v]) => v === true).map(([k]) => k.replace('can','').replace(/([A-Z])/g,' $1').trim().toLowerCase());
                      // BUG_008: Format dates as DD MMM (not ISO)
                      const fmtDate = (d: string) => { try { const dt = new Date(d); return isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }); } catch { return d || '—'; } };
                      const dateRange = `${fmtDate(p.startDate)} - ${fmtDate(p.endDate)}`;
                      // BUG_006: Build scope text from leave types, max days, activation condition
                      const ltNames = (p.leaveTypeNames || []).length > 0 ? p.leaveTypeNames.join(', ') : 'All types';
                      const maxDays = p.maxLeaveDays > 0 ? `up to ${p.maxLeaveDays} days` : 'unlimited';
                      const condLabel = p.activationCondition === 'on_leave' ? 'when on leave' : p.activationCondition === 'always' ? 'always' : `after ${p.slaHours || 24}h escalation matrix`;
                      const scopeText = `${ltNames} · ${maxDays} · ${condLabel}`;
                      // BUG_007: Avatar initials
                      const initials = (name: string) => (name || '?').split(' ').map((p: string) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
                      const avatarColor = (name: string) => { const colors = ['bg-blue-100 text-blue-700','bg-emerald-100 text-emerald-700','bg-violet-100 text-violet-700','bg-amber-100 text-amber-700','bg-rose-100 text-rose-700']; let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return colors[h % colors.length]; };
                      return (
                        <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50/30">
                          {/* BUG_007: Avatar + name + ID */}
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-bold ${avatarColor(p.approverName || '')}`}>{initials(p.approverName || '')}</div>
                              <div className="min-w-0">
                                <p className="text-[12.5px] font-semibold text-slate-800 truncate">{p.approverName}</p>
                                <p className="text-[10px] text-slate-400 truncate">{p.approverEmpId || ''}</p>
                              </div>
                              <FiChevronRight className="w-3.5 h-3.5 text-slate-300 flex-shrink-0" />
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-bold ${avatarColor(p.proxyName || '')}`}>{initials(p.proxyName || '')}</div>
                              <div className="min-w-0">
                                <p className="text-[12.5px] font-semibold text-slate-800 truncate">{p.proxyName}</p>
                                <p className="text-[10px] text-slate-400 truncate">{p.proxyEmpId || ''}</p>
                              </div>
                            </div>
                            {p.reason && <p className="text-[10px] text-slate-400 mt-1 truncate">{p.reason}</p>}
                          </td>
                          {/* BUG_006: Scope column with leave type chips + max days + condition */}
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1 mb-1">
                              {(p.leaveTypeNames || ['All Types']).map((lt: string) => (
                                <span key={lt} className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 text-slate-600">{lt}</span>
                              ))}
                            </div>
                            <p className="text-[10px] text-slate-400">{maxDays} · {condLabel}</p>
                          </td>
                          {/* BUG_008: Date format DD MMM */}
                          <td className="px-4 py-3 text-[11.5px] text-slate-600 whitespace-nowrap">{dateRange}</td>
                          <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold capitalize ${statusColors[p.status] || 'bg-slate-100 text-slate-500'}`}>{p.status}</span></td>
                          {/* BUG_009: Permissions as chips */}
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1 max-w-[160px]">
                              {permList.slice(0, 2).map((perm: string) => (
                                <span key={perm} className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-50 text-blue-600 capitalize">{perm.split(' ')[0]}</span>
                              ))}
                              {permList.length > 2 && <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 text-slate-500" title={permList.join(', ')}>+{permList.length - 2}</span>}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <button onClick={() => toggleProxyEnabled(p)} className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${p.isEnabled ? 'bg-blue-500' : 'bg-slate-300'}`}>
                              <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${p.isEnabled ? 'translate-x-5' : 'translate-x-1'}`} />
                            </button>
                          </td>
                          {/* BUG_010: Remove delete icon — only Edit (disable via toggle instead) */}
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <button onClick={() => { setEditingProxy(p); setShowProxyModal(true); }} className="text-xs font-semibold text-blue-600 hover:text-blue-700"><FiEdit2 className="w-3.5 h-3.5 inline" /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right: Awaiting Action panel */}
        <div className="col-span-12 lg:col-span-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden sticky top-4">
            {/* BUG_012: Fixed header with overdue count badge */}
            <div className="px-5 py-4 border-b border-slate-100">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-medium text-slate-700">Awaiting Action</h3>
                {/* BUG_003: Show actual overdue count from leave requests */}
                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-red-100 text-red-700">{overdueRequests.length} overdue</span>
              </div>
              <p className="text-[11.5px] text-slate-500 mt-1">Requests stuck with an approver past the escalation matrix. Route them to the configured proxy, or pick another one.</p>
            </div>
            <div className="p-4 space-y-3">
              {overdueRequests.length === 0 ? (
                <div className="text-center py-8 text-slate-400">
                  <FiCheckCircle className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                  <p className="text-xs">No overdue requests. All approvals are within the escalation matrix.</p>
                </div>
              ) : (
                /* BUG_003: Show leave request details (employee, leave type, days, waiting time) */
                overdueRequests.map((req: any) => {
                  const matchingProxy = proxyDelegations.find(p => p.status === 'active' && p.approverId === req.currentApproverEmployeeId);
                  return (
                    <div key={req.id} className="p-3 rounded-lg border border-amber-200 bg-amber-50">
                      <div className="flex items-center justify-between mb-1">
                        <p className="text-[12.5px] font-semibold text-slate-800">{req.employeeName}</p>
                        <span className="text-[10px] font-bold text-amber-700">{req.hoursWaiting}h waiting</span>
                      </div>
                      <div className="flex items-center gap-2 mb-2">
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-50 text-blue-600">{req.leaveTypeName}</span>
                        <span className="text-[11px] text-slate-500">{req.days} day(s)</span>
                        <span className="text-[10px] text-slate-400">waiting on {req.approverName || 'approver'}</span>
                      </div>
                      <p className="text-[10px] text-slate-400 mb-2">Request ID: {req.ticketCode || req.id.slice(-6)}</p>
                      <div className="flex gap-1.5">
                        {/* BUG_012: Dropdown starts with 'Choose proxy' */}
                        <select
                          className="flex-1 h-8 px-2 rounded-lg border border-slate-200 text-[11.5px] bg-white"
                          defaultValue=""
                          onChange={e => setSelectedProxyForRoute(e.target.value)}
                        >
                          <option value="">— Choose proxy —</option>
                          {proxyDelegations.filter(p => p.status === 'active').map(p => (
                            <option key={p.id} value={p.proxyId}>{p.proxyName}</option>
                          ))}
                        </select>
                        {/* BUG_004: Route button works + BUG_012: Green button */}
                        <button
                          onClick={() => routeRequest(req.id)}
                          disabled={!selectedProxyForRoute}
                          className="h-8 px-3 rounded-lg bg-blue-600 text-white text-[11.5px] font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                        >Route</button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Proxy inline form (replaces the popup modal) */}
      {showProxyModal && (
        <ProxyForm
          editing={editingProxy}
          employees={employees}
          leaveTypes={leaveTypes}
          onSave={saveProxy}
          onClose={() => { setShowProxyModal(false); setEditingProxy(null); }}
          saving={proxySaving}
        />
      )}
    </>
  );
}

/* ─── Proxy Form Component (inline panel, not a popup) ─── */
function ProxyForm({ editing, employees, leaveTypes, onSave, onClose, saving }: {
  editing: any | null;
  employees: EmpOption[];
  leaveTypes: LeaveType[];
  onSave: (data: any) => void;
  onClose: () => void;
  saving: boolean;
}) {
  const [form, setForm] = useState({
    approverId: editing?.approverId || '',
    proxyId: editing?.proxyId || '',
    startDate: editing?.startDate || new Date().toISOString().split('T')[0],
    endDate: editing?.endDate || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
    activationCondition: editing?.activationCondition || 'sla_timeout',
    slaHours: editing?.slaHours || 24,
    leaveTypeIds: editing?.leaveTypeIds || ['all'],
    maxLeaveDays: editing?.maxLeaveDays || 0,
    reason: editing?.reason || '',
    notifyOriginalApprover: editing?.notifyOriginalApprover ?? true,
    showProxyNameToEmployee: editing?.showProxyNameToEmployee ?? true,
    isEnabled: editing?.isEnabled ?? true,
    permissions: editing?.permissions || {
      canApprove: true, canReject: true, canReturnForClarification: true,
      canModifyDates: false, canChangeLeaveType: false,
      canPartiallyApprove: false, canCancelApproved: false, canRedelegate: false,
    },
  });

  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }));
  const setPerm = (k: string, v: boolean) => setForm(f => ({ ...f, permissions: { ...f.permissions, [k]: v } }));
  const toggleLeaveType = (id: string) => {
    setForm(f => {
      let current = f.leaveTypeIds.includes('all') ? [] : [...f.leaveTypeIds];
      if (current.includes(id)) current = current.filter(x => x !== id);
      else current.push(id);
      if (current.length === 0) current = ['all'];
      return { ...f, leaveTypeIds: current };
    });
  };

  const PERMISSION_FIELDS = [
    { key: 'canApprove', label: 'Approve' },
    { key: 'canReject', label: 'Reject (with reason)' },
    { key: 'canReturnForClarification', label: 'Return for clarification' },
    { key: 'canModifyDates', label: 'Modify dates / duration' },
    { key: 'canChangeLeaveType', label: 'Change leave type (e.g. CL \u2192 LWP)' },
    { key: 'canPartiallyApprove', label: 'Partially approve' },
    { key: 'canCancelApproved', label: 'Cancel approved leave' },
    { key: 'canRedelegate', label: 'Re-delegate to another person' },
  ];

  // Show all employees with a role (for the dropdowns)
  const empOptions = employees.length > 0 ? employees : [];

  // ─── Scope filter toggle + multi-select ───
  // ─── Three independent scope toggles + dropdowns ───
  // Each toggle is independent: Branch, Department, Designation.
  // When a toggle is ON → its dropdown appears.
  // When OFF → the dropdown is hidden and no filtering happens for that field.
  const [branchFilterOn, setBranchFilterOn] = useState(!!(editing?.branchIds?.length));
  const [deptFilterOn, setDeptFilterOn] = useState(!!(editing?.departmentIds?.length));
  const [designationFilterOn, setDesignationFilterOn] = useState(!!(editing?.designationIds?.length));
  const [branchList, setBranchList] = useState<Array<{id:string;name:string}>>([]);
  const [deptList, setDeptList] = useState<Array<{id:string;name:string}>>([]);
  const [designationList, setDesignationList] = useState<Array<{id:string;title:string}>>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(editing?.branchIds?.[0] || '');
  const [selectedDeptId, setSelectedDeptId] = useState<string>(editing?.departmentIds?.[0] || '');
  const [selectedDesignationId, setSelectedDesignationId] = useState<string>(editing?.designationIds?.[0] || '');

  // Fetch branches, departments, designations from the company APIs
  useEffect(() => {
    const h = getAuthHeaders();
    Promise.all([
      fetch('/api/branches?limit=200', { headers: h }).catch(() => null),
      fetch('/api/departments?limit=200', { headers: h }).catch(() => null),
      fetch('/api/designations?limit=200', { headers: h }).catch(() => null),
    ]).then(async ([brRes, deptRes, desigRes]) => {
      if (brRes?.ok) { const d = await brRes.json(); setBranchList(d.data || d.branches || []); }
      if (deptRes?.ok) { const d = await deptRes.json(); setDeptList(d.data || d.departments || []); }
      if (desigRes?.ok) { const d = await desigRes.json(); setDesignationList(d.data || d.designations || []); }
    }).catch(() => {});
  }, []);

  // Multi-select toggle helper
  const toggleId = (id: string, list: string[], setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
  };

  // Build a lookup map from branch/dept/designation ID → name
  const branchNameById = new Map(branchList.map(b => [b.id, b.name]));
  const deptNameById = new Map(deptList.map(d => [d.id, d.name]));
  const desigNameById = new Map(designationList.map(d => [d.id, d.title]));

  // Helper: case-insensitive name match
  const nameMatch = (empVal: string | undefined, lookupVal: string | undefined): boolean => {
    if (!empVal || !lookupVal) return false;
    return empVal.trim().toLowerCase() === lookupVal.trim().toLowerCase();
  };

  // Filter employees based on the active toggles + selected values.
  // Each filter only applies when its toggle is ON AND a value is selected.
  const filteredEmps = empOptions.filter(e => {
    if (branchFilterOn && selectedBranchId) {
      const branchName = branchNameById.get(selectedBranchId);
      if (!nameMatch(e.branch, branchName)) return false;
    }
    if (deptFilterOn && selectedDeptId) {
      const deptName = deptNameById.get(selectedDeptId);
      if (!nameMatch(e.department, deptName)) return false;
    }
    if (designationFilterOn && selectedDesignationId) {
      const desigName = desigNameById.get(selectedDesignationId);
      if (!nameMatch(e.designation, desigName)) return false;
    }
    return true;
  });

  // Format employee label with branch/dept/designation for easy identification
  const empLabel = (e: EmpOption) => {
    const parts = [e.name];
    if (e.designation) parts.push(`(${e.designation})`);
    if (e.department) parts.push(`\u2014 ${e.department}`);
    if (e.branch) parts.push(`\u00b7 ${e.branch}`);
    return parts.join(' ');
  };

  const submit = () => {
    if (!form.approverId || !form.proxyId) { toast.error('Select both approver and proxy'); return; }
    if (form.approverId === form.proxyId) { toast.error('Approver and proxy cannot be the same'); return; }
    if (!form.startDate || !form.endDate) { toast.error('Date range is required'); return; }
    onSave({ ...form, branchIds: selectedBranchId ? [selectedBranchId] : [], departmentIds: selectedDeptId ? [selectedDeptId] : [], designationIds: selectedDesignationId ? [selectedDesignationId] : [] });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
        <div>
          <h3 className="text-lg font-bold text-slate-900">{editing ? 'Edit Proxy Approver' : 'Assign Proxy Approver'}</h3>
          <p className="text-sm text-slate-500 mt-0.5">Delegate approval authority when the original approver is unavailable or misses the escalation matrix.</p>
        </div>
        <button onClick={onClose} className="h-9 px-4 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5">
          <FiX className="w-4 h-4" /> Close
        </button>
      </div>

      {/* Body */}
      <div className="p-6 space-y-5">
        {/* ─── Three independent toggle + dropdown rows ─── */}
        {/* Branch toggle */}
        <div className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-100">
          <button
            type="button"
            onClick={() => { setBranchFilterOn(!branchFilterOn); if (branchFilterOn) setSelectedBranchId(''); }}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${branchFilterOn ? 'bg-blue-500' : 'bg-slate-300'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${branchFilterOn ? 'translate-x-5' : 'translate-x-1'}`} />
          </button>
          <span className="text-[12.5px] font-semibold text-slate-700 w-20 flex-shrink-0">Branch</span>
          {branchFilterOn ? (
            <select
              value={selectedBranchId}
              onChange={e => setSelectedBranchId(e.target.value)}
              className="flex-1 h-9 px-2 rounded-lg border border-slate-200 text-[12.5px] bg-white"
            >
              <option value="">All Branches</option>
              {branchList.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          ) : (
            <span className="text-[11px] text-slate-400">Toggle ON to filter by branch</span>
          )}
        </div>

        {/* Department toggle */}
        <div className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-100">
          <button
            type="button"
            onClick={() => { setDeptFilterOn(!deptFilterOn); if (deptFilterOn) setSelectedDeptId(''); }}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${deptFilterOn ? 'bg-blue-500' : 'bg-slate-300'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${deptFilterOn ? 'translate-x-5' : 'translate-x-1'}`} />
          </button>
          <span className="text-[12.5px] font-semibold text-slate-700 w-20 flex-shrink-0">Department</span>
          {deptFilterOn ? (
            <select
              value={selectedDeptId}
              onChange={e => setSelectedDeptId(e.target.value)}
              className="flex-1 h-9 px-2 rounded-lg border border-slate-200 text-[12.5px] bg-white"
            >
              <option value="">All Departments</option>
              {deptList.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          ) : (
            <span className="text-[11px] text-slate-400">Toggle ON to filter by department</span>
          )}
        </div>

        {/* Designation toggle */}
        <div className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-100">
          <button
            type="button"
            onClick={() => { setDesignationFilterOn(!designationFilterOn); if (designationFilterOn) setSelectedDesignationId(''); }}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${designationFilterOn ? 'bg-blue-500' : 'bg-slate-300'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${designationFilterOn ? 'translate-x-5' : 'translate-x-1'}`} />
          </button>
          <span className="text-[12.5px] font-semibold text-slate-700 w-20 flex-shrink-0">Designation</span>
          {designationFilterOn ? (
            <select
              value={selectedDesignationId}
              onChange={e => setSelectedDesignationId(e.target.value)}
              className="flex-1 h-9 px-2 rounded-lg border border-slate-200 text-[12.5px] bg-white"
            >
              <option value="">All Designations</option>
              {designationList.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          ) : (
            <span className="text-[11px] text-slate-400">Toggle ON to filter by designation</span>
          )}
        </div>

        {/* Employee count when any filter is active */}
        {((branchFilterOn && selectedBranchId) || (deptFilterOn && selectedDeptId) || (designationFilterOn && selectedDesignationId)) && (
          <p className="text-[11px] text-slate-500 px-1">
            Showing {filteredEmps.length} of {empOptions.length} employees
          </p>
        )}

        {/* Approver + Proxy */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Original Approver <span className="text-red-500">*</span></label>
            <select value={form.approverId} onChange={e => set('approverId', e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm bg-white">
              <option value="">— Select approver —</option>
              {filteredEmps.map(e => <option key={e.id} value={e.id}>{empLabel(e)}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Proxy Approver <span className="text-red-500">*</span></label>
            <select value={form.proxyId} onChange={e => set('proxyId', e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm bg-white">
              <option value="">— Select proxy —</option>
              {filteredEmps.filter(e => e.id !== form.approverId).map(e => <option key={e.id} value={e.id}>{empLabel(e)}</option>)}
            </select>
          </div>
        </div>

        {/* Date range */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Start Date <span className="text-red-500">*</span></label>
            <input type="date" value={form.startDate} onChange={e => set('startDate', e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" />
          </div>
          <div>
            <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">End Date <span className="text-red-500">*</span></label>
            <input type="date" value={form.endDate} min={form.startDate} onChange={e => set('endDate', e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" />
          </div>
        </div>

        {/* Activation condition */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Activation Condition</label>
            <select value={form.activationCondition} onChange={e => set('activationCondition', e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm bg-white">
              {/* BUG_005: Three activation options with clear labels */}
              <option value="on_leave">When approver is on leave</option>
              <option value="always">Always during this period</option>
              <option value="sla_timeout">After escalation matrix of N hours</option>
            </select>
          </div>
          {form.activationCondition === 'sla_timeout' && (
            <div>
              <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Escalation Hours (auto-escalate after)</label>
              <input type="number" min={1} value={form.slaHours} onChange={e => set('slaHours', parseInt(e.target.value) || 24)} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" />
            </div>
          )}
        </div>

        {/* Leave types */}
        <div>
          <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Leave Types</label>
          <div className="flex flex-wrap gap-1.5">
            <button onClick={() => set('leaveTypeIds', ['all'])}
              className={`px-2.5 py-1 rounded text-[11px] font-bold border ${form.leaveTypeIds.includes('all') ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'border-slate-200 text-slate-500'}`}>All Types</button>
            {leaveTypes.map(lt => (
              <button key={lt.id} onClick={() => toggleLeaveType(lt.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-bold border ${form.leaveTypeIds.includes(lt.id) ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'border-slate-200 text-slate-500'}`}>{lt.code}</button>
            ))}
          </div>
        </div>

        {/* Max leave days */}
        <div>
          <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Max leave days proxy can approve (0 = unlimited, escalate if exceeded)</label>
          <input type="number" min={0} value={form.maxLeaveDays} onChange={e => set('maxLeaveDays', parseInt(e.target.value) || 0)} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" />
        </div>

        {/* Permissions */}
        <div>
          <label className="block text-[12.5px] font-semibold text-slate-700 mb-2">Proxy Permissions</label>
          <div className="grid grid-cols-2 gap-2 p-3 rounded-lg bg-slate-50 border border-slate-100">
            {PERMISSION_FIELDS.map(p => (
              <label key={p.key} className="flex items-center gap-2 text-[12.5px] text-slate-700 cursor-pointer">
                <input type="checkbox" checked={form.permissions[p.key] === true} onChange={e => setPerm(p.key, e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600" />
                {p.label}
              </label>
            ))}
          </div>
        </div>

        {/* Reason */}
        <div>
          <label className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">Reason (optional)</label>
          <textarea rows={2} value={form.reason} onChange={e => set('reason', e.target.value)} placeholder="e.g. Annual leave, business trip"
            className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none" />
        </div>

        {/* Notification options */}
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-[12.5px] text-slate-700 cursor-pointer">
            <input type="checkbox" checked={form.notifyOriginalApprover} onChange={e => set('notifyOriginalApprover', e.target.checked)} className="w-4 h-4 rounded border-slate-300 text-emerald-600" />
            Notify original approver of proxy actions
          </label>
          <label className="flex items-center gap-2 text-[12.5px] text-slate-700 cursor-pointer">
            <input type="checkbox" checked={form.showProxyNameToEmployee} onChange={e => set('showProxyNameToEmployee', e.target.checked)} className="w-4 h-4 rounded border-slate-300 text-emerald-600" />
            Show proxy name to employee
          </label>
        </div>

        {/* Enabled toggle */}
        <div className="flex items-center justify-between p-3 rounded-lg border border-slate-100">
          <span className="text-[12.5px] font-semibold text-slate-700">Enabled</span>
          <button onClick={() => set('isEnabled', !form.isEnabled)} className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${form.isEnabled ? 'bg-blue-500' : 'bg-slate-300'}`}>
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${form.isEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100">
        <button onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button onClick={submit} disabled={saving} className="px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5">
          {saving ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiSave className="w-4 h-4" />} Save Proxy
        </button>
      </div>
    </div>
  );
}
