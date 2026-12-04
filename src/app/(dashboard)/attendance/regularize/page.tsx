'use client';

import { useEffect, useState, useCallback } from 'react';
import { FiClock, FiPlus, FiRefreshCw, FiZap, FiCheckCircle, FiXCircle, FiEye, FiX, FiEdit2, FiUnlock, FiLock } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import ModuleTips from '@/components/ModuleTips';
import TimePickerAmPm from '@/components/TimePickerAmPm';
import ApproverChainPreview from '@/components/ApproverChainPreview';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface Regularization {
  id: string;
  date: string;
  punchType: string;
  requestedTime: string;
  reason: string;
  status: string;
  isWeekend: boolean;
  isHoliday: boolean;
  aiSuggestedTime: string | null;
  aiConfidence: number | null;
  comments: string | null;
  employee?: { id: string; firstName: string; lastName: string; employeeId: string };
}

interface AttendanceContext {
  checkIn?: string | null;
  checkOut?: string | null;
  breakIn?: string | null;
  breakOut?: string | null;
  breakMinutes?: number | null;
  workHours?: number | null;
  status?: string | null;
}

/* Task 161 — release window state served by /api/attendance/regularization-release */
interface RegularizationWindowState {
  open: boolean;
  legacy: boolean;
  reason: string | null;
  cutoffDate: string | null;
  daysLeft: number | null;
  release: { releasedByName?: string; releasedAt?: string } | null;
  canManage?: boolean;
}

export default function RegularizePage() {
  const { user } = useAuthStore();
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const selectedTenantId = useCompanyContextStore(s => s.selectedTenantId);
  const isAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(user?.role || '');
  // BGV view-only restriction (2026-12): no regularization while BGV is in process
  const bgvViewOnly = user?.employee?.bgvAccessRestricted === true;

  const [items, setItems] = useState<Regularization[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [viewTarget, setViewTarget] = useState<Regularization | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [attendanceContext, setAttendanceContext] = useState<AttendanceContext | null>(null);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [regWindow, setRegWindow] = useState<RegularizationWindowState | null>(null);

  const [form, setForm] = useState({
    date: new Date().toISOString().split('T')[0],
    punchType: 'check_in',
    requestedTime: '',
    reason: '',
  });

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const sq = scopeQuery();
      const r = await fetch(`/api/attendance/regularize?limit=100${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setItems(d.regularizations || []);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [scopeQuery, selectedTenantId]);

  useEffect(() => { fetchItems(); }, [fetchItems]);

  // Task 161 — the release window banner (open/closed) + apply gating
  useEffect(() => {
    fetch('/api/attendance/regularization-release', { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => { if (d && typeof d.open === 'boolean') setRegWindow(d as RegularizationWindowState); })
      .catch(() => { /* window state is optional — page stays usable */ });
  }, []);

  useEffect(() => {
    if (!showForm || !form.date || !form.punchType) { setAttendanceContext(null); return; }
    let cancelled = false;
    setAttendanceLoading(true);
    fetch(`/api/attendance?date=${encodeURIComponent(form.date)}&limit=1`, { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(d => { if (!cancelled) setAttendanceContext((d.attendance || d.records || [])[0] || null); })
      .catch(() => { if (!cancelled) setAttendanceContext(null); })
      .finally(() => { if (!cancelled) setAttendanceLoading(false); });
    return () => { cancelled = true; };
  }, [showForm, form.date, form.punchType]);

  const handleSubmit = async () => {
    // Trim-validate the reason — whitespace-only input must be rejected
    if (!form.date || (form.punchType !== 'production_shortfall' && !form.requestedTime) || !form.reason.trim()) {
      toast.error(form.date && form.requestedTime && !form.reason.trim()
        ? 'Reason is required and cannot be empty or whitespace-only'
        : 'All fields are required');
      return;
    }
    setSubmitting(true);
    try {
      const dt = form.punchType === 'production_shortfall' ? null : new Date(`${form.date}T${form.requestedTime}`);
      const r = await fetch(editingId ? `/api/attendance/regularize/${editingId}` : '/api/attendance/regularize', {
        method: editingId ? 'PUT' : 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ date: form.date, punchType: form.punchType, requestedTime: dt, reason: form.reason, clientToday: new Date().toLocaleDateString('en-CA') }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      toast.success(editingId ? 'Regularization request updated' : 'Regularization request submitted');
      setShowForm(false);
      setEditingId(null);
      setForm({ date: new Date().toISOString().split('T')[0], punchType: 'check_in', requestedTime: '', reason: '' });
      fetchItems();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (r: Regularization) => {
    if (r.status !== 'pending') return;
    setEditingId(r.id);
    setForm({
      date: new Date(r.date).toISOString().slice(0, 10),
      punchType: r.punchType,
      requestedTime: new Date(r.requestedTime).toISOString().slice(11, 16),
      reason: r.reason || '',
    });
    setShowForm(true);
  };

  const cancelRequest = async (id: string) => {
    if (!confirm('Cancel this pending regularization request? This cannot be undone.')) return;
    try {
      const r = await fetch(`/api/attendance/regularize/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed to cancel request');
      toast.success('Regularization request cancelled');
      fetchItems();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to cancel request');
    }
  };

  const handleAction = async (id: string, action: 'approved' | 'rejected') => {
    if (!confirm(`${action === 'approved' ? 'Approve' : 'Reject'} this regularization?`)) return;
    try {
      const r = await fetch(`/api/attendance/regularize/${id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: action }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      toast.success(`Request ${action}`);
      fetchItems();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    }
  };

  const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const fmtTime = (d: string) => new Date(d).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  // Task 161 — window closed for this cycle: employees cannot self-apply
  // (admins/HR keep proxy-apply). Legacy (never released) stays always open.
  const windowClosedForMe = Boolean(regWindow && !regWindow.legacy && !regWindow.open && !isAdmin);
  const cutoffLabel = regWindow?.cutoffDate ? fmtDate(regWindow.cutoffDate) : null;

  return (
    <div className="space-y-6">
      {bgvViewOnly && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
          <h2 className="font-bold text-amber-800">BGV In Progress — View-Only Access</h2>
          <p className="mt-1 text-sm text-amber-700">Your background verification is still in process. You can view your attendance but cannot submit regularization requests. Full access is enabled automatically once your BGV is approved and passed.</p>
        </div>
      )}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <FiClock className="w-6 h-6 text-cyan-500" />
            Attendance Regularization
          </h1>
          <p className="text-sm text-slate-500 mt-1">Submit missed-punch requests · AI-assisted · manager approval</p>
        </div>
        <button
          onClick={() => (windowClosedForMe || bgvViewOnly ? (bgvViewOnly ? toast.error('View-only access — regularization is disabled until your BGV is approved.') : toast.error('The regularization window is currently closed. You will be notified when HR releases it.')) : setShowForm(!showForm))}
          disabled={windowClosedForMe || bgvViewOnly}
          className={`3boxes-btn-primary flex items-center gap-2 ${windowClosedForMe ? 'opacity-50 cursor-not-allowed' : ''}`}
          title={windowClosedForMe ? 'Regularization window is closed' : undefined}
        >
          <FiPlus className="w-4 h-4" /> Request Regularization
        </button>
      </div>

      {/* Task 161 — release window banner */}
      {regWindow && !regWindow.legacy && (
        regWindow.open ? (
          <div className="thb-card p-4 border-l-4 border-l-emerald-500 bg-emerald-50/60 flex items-start gap-3">
            <FiUnlock className="w-5 h-5 text-emerald-600 mt-0.5 flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-800">Regularization window is open{cutoffLabel ? ` — apply before ${cutoffLabel}` : ''}</p>
              <p className="text-xs text-emerald-700 mt-0.5">
                Released by {regWindow.release?.releasedByName || 'HR'}{regWindow.daysLeft != null && regWindow.daysLeft > 0 ? ` · ${regWindow.daysLeft} day(s) left before the payroll cut-off` : ' · payroll cut-off is today'}.
                You can submit regularization requests for your missed punches now.
              </p>
            </div>
          </div>
        ) : (
          <div className="thb-card p-4 border-l-4 border-l-amber-500 bg-amber-50/60 flex items-start gap-3">
            <FiLock className="w-5 h-5 text-amber-600 mt-0.5 flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-amber-800">Regularization window is closed for this cycle</p>
              <p className="text-xs text-amber-700 mt-0.5">
                {regWindow.reason === 'past_payroll_cutoff'
                  ? `The payroll cut-off${cutoffLabel ? ` (${cutoffLabel})` : ''} has passed — new regularization requests are disabled until HR releases the next cycle.`
                  : 'HR has not released the regularization window for this cycle yet. You will receive an email and in-app notification when it opens.'}
                {regWindow.canManage ? ' As an HR admin you can release it from Attendance → Approval Workflows.' : ''}
              </p>
            </div>
          </div>
        )
      )}

      <ModuleTips moduleKey="attendance-regularize">
        <p><strong>REQ-REG-01..03:</strong> Employees can request a forgotten Check-In or Check-Out. The AI suggests the most likely time based on history. Regularizations on weekends/holidays require manager + HR approval.</p>
      </ModuleTips>

      {showForm && (
        <div className="thb-card p-6 border-l-4 border-l-cyan-500">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-slate-800">New Regularization</h2>
            <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-700">✕</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Date <span className="text-red-500 font-bold">*</span></label>
              <input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className="3boxes-input w-full" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Punch Type <span className="text-red-500 font-bold">*</span></label>
              <select value={form.punchType} onChange={e => setForm({ ...form, punchType: e.target.value })} className="3boxes-input w-full">
                <option value="check_in">Check-In (forgot to clock in)</option>
                <option value="check_out">Check-Out (forgot to clock out)</option>
                <option value="break_in">Break-In (incorrect break start)</option>
                <option value="break_out">Break-Out (incorrect break return)</option>
                <option value="production_shortfall">Production Hours Shortfall (under 8 hours)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Actual Time {form.punchType === 'production_shortfall' ? <span className="text-slate-400">(Not applicable)</span> : <span className="text-red-500 font-bold">*</span>}</label>
              <TimePickerAmPm value={form.requestedTime} onChange={v => setForm({ ...form, requestedTime: v })} className="w-full" disabled={form.punchType === 'production_shortfall'} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Reason <span className="text-red-500 font-bold">*</span></label>
              <input type="text" value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} className="3boxes-input w-full" placeholder="e.g. Forgot to punch in after meeting" />
            </div>
          </div>
          {form.date && form.punchType && (
            <div className="mt-4 rounded-lg border border-cyan-100 bg-cyan-50/50 p-4">
              <p className="text-sm font-semibold text-slate-700 mb-3">Attendance details for selected date</p>
              {attendanceLoading ? <p className="text-xs text-slate-500">Loading attendance details…</p> : attendanceContext ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  {([['Check-in', attendanceContext.checkIn], ['Check-out', attendanceContext.checkOut], ['Break-in', attendanceContext.breakIn], ['Break-out', attendanceContext.breakOut]] as const).map(([label, value]) => (
                    <div key={label}><p className="text-slate-500">{label}</p><p className="font-semibold text-slate-800">{value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}</p></div>
                  ))}
                  <div><p className="text-slate-500">Break duration</p><p className="font-semibold text-slate-800">{attendanceContext.breakMinutes ?? 0} min</p></div>
                  <div><p className="text-slate-500">Production hours</p><p className="font-semibold text-slate-800">{attendanceContext.workHours ?? '—'}</p></div>
                  <div><p className="text-slate-500">Status</p><p className="font-semibold text-slate-800 capitalize">{attendanceContext.status?.replace('_', ' ') || '—'}</p></div>
                </div>
              ) : <p className="text-xs text-slate-500">No attendance record found for this date.</p>}
            </div>
          )}
          <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <p className="text-xs text-amber-700">
              <FiZap className="w-3.5 h-3.5 inline mr-1" />
              <strong>AI Suggestion:</strong> After submission, the system will suggest the most likely time based on your last 30 days of check-in history. You can accept the suggestion or keep your requested time.
            </p>
          </div>
          <ApproverChainPreview module="regularize" compact />
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setShowForm(false)} className="3boxes-btn-secondary">Cancel</button>
            <button onClick={handleSubmit} disabled={submitting || bgvViewOnly} className="3boxes-btn-primary flex items-center gap-2">
              {submitting ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiPlus className="w-4 h-4" />}
              Submit Request
            </button>
          </div>
        </div>
      )}

      <div className="thb-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {isAdmin && <th className="text-left px-4 py-3 font-semibold text-slate-700">Employee</th>}
                <th className="text-left px-4 py-3 font-semibold text-slate-700">Date</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-700">Punch Type</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-700">Requested</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-700">AI Suggestion</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-700">Reason</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-700">Flags</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-700">Status</th>
                <th className="text-right px-4 py-3 font-semibold text-slate-700">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={isAdmin ? 9 : 8} className="text-center py-8 text-slate-400">Loading...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={isAdmin ? 9 : 8} className="text-center py-12 text-slate-500">No regularization requests yet</td></tr>
              ) : items.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  {isAdmin && <td className="px-4 py-3 text-slate-700">{r.employee ? `${r.employee.firstName} ${r.employee.lastName}` : '—'}</td>}
                  <td className="px-4 py-3 text-slate-700">{fmtDate(r.date)}</td>
                  <td className="px-4 py-3 text-slate-700 capitalize">{r.punchType.replace('_', '-')}</td>
                  <td className="px-4 py-3 text-slate-700">{fmtTime(r.requestedTime)}</td>
                  <td className="px-4 py-3 text-slate-700">
                    {r.aiSuggestedTime ? (
                      <span className="text-green-700 text-xs">
                        {fmtTime(r.aiSuggestedTime)}
                        {r.aiConfidence != null && <span className="text-slate-400 ml-1">({Math.round(r.aiConfidence * 100)}%)</span>}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-600 max-w-xs truncate">{r.reason}</td>
                  <td className="px-4 py-3">
                    {r.isWeekend && <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded mr-1">Weekend</span>}
                    {r.isHoliday && <span className="text-[10px] px-1.5 py-0.5 bg-teal-100 text-teal-700 rounded">Holiday</span>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`thb-badge ${
                      r.status === 'approved' ? 'thb-badge-success' :
                      r.status === 'rejected' ? 'thb-badge-error' : 'thb-badge-warning'
                    }`}>{r.status}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => setViewTarget(r)} className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-600 hover:bg-cyan-50 transition-colors" title="View Regularization">
                        <FiEye className="w-4 h-4" />
                      </button>
                      {!isAdmin && r.status === 'pending' && (
                        <>
                          <button onClick={() => startEdit(r)} className="p-1.5 text-slate-500 hover:text-cyan-600 hover:bg-cyan-50 rounded" title="Edit pending request">
                            <FiEdit2 className="w-4 h-4" />
                          </button>
                          <button onClick={() => cancelRequest(r.id)} className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded" title="Cancel pending request">
                            <FiX className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      {isAdmin && r.status === 'pending' && (
                        <>
                          <button onClick={() => handleAction(r.id, 'approved')} className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded" title="Approve">
                            <FiCheckCircle className="w-4 h-4" />
                          </button>
                          <button onClick={() => handleAction(r.id, 'rejected')} className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded" title="Reject">
                            <FiXCircle className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─── View Regularization Modal ─── */}
      {viewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" onClick={() => setViewTarget(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            {/* Header */}
            <div className="flex items-start justify-between p-5 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  <FiClock className="w-5 h-5 text-cyan-500" /> Attendance Regularization
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">Request ID: {viewTarget.id}</p>
              </div>
              <button onClick={() => setViewTarget(null)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors" title="Close">
                <FiX className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {/* Summary grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {isAdmin && (
                  <div className="col-span-2 sm:col-span-1">
                    <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Employee</p>
                    <p className="text-sm font-medium text-slate-800">{viewTarget.employee ? `${viewTarget.employee.firstName} ${viewTarget.employee.lastName}` : '—'}</p>
                    <p className="text-xs text-slate-400">{viewTarget.employee?.employeeId || '—'}</p>
                  </div>
                )}
                <div>
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Date</p>
                  <p className="text-sm text-slate-700">{fmtDate(viewTarget.date)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Punch Type</p>
                  <p className="text-sm text-slate-700 capitalize">{viewTarget.punchType.replace('_', '-')}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Requested Time</p>
                  <p className="text-sm text-slate-700">{fmtTime(viewTarget.requestedTime)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">AI Suggestion</p>
                  <p className="text-sm text-slate-700">
                    {viewTarget.aiSuggestedTime ? (
                      <span className="text-emerald-700">
                        {fmtTime(viewTarget.aiSuggestedTime)}
                        {viewTarget.aiConfidence != null && <span className="text-slate-400 ml-1">({Math.round(viewTarget.aiConfidence * 100)}%)</span>}
                      </span>
                    ) : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Status</p>
                  <span className={`thb-badge ${
                    viewTarget.status === 'approved' ? 'thb-badge-success' :
                    viewTarget.status === 'rejected' ? 'thb-badge-error' : 'thb-badge-warning'
                  }`}>{viewTarget.status}</span>
                </div>
              </div>

              {/* Flags */}
              {(viewTarget.isWeekend || viewTarget.isHoliday) && (
                <div className="flex items-center gap-2">
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Flags:</p>
                  {viewTarget.isWeekend && <span className="text-[10px] px-2 py-0.5 bg-amber-100 text-amber-700 rounded">Weekend</span>}
                  {viewTarget.isHoliday && <span className="text-[10px] px-2 py-0.5 bg-teal-100 text-teal-700 rounded">Holiday</span>}
                </div>
              )}

              {/* Reason */}
              <div>
                <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Reason</p>
                <p className="text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100 min-h-[38px]">{viewTarget.reason || '—'}</p>
              </div>

              {/* Comments */}
              {viewTarget.comments && (
                <div>
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Approver Comments</p>
                  <p className="text-sm text-slate-700 bg-amber-50 rounded-lg px-3 py-2 border border-amber-100">{viewTarget.comments}</p>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-slate-100">
              <button onClick={() => setViewTarget(null)} className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
