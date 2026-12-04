'use client';

import { useEffect, useState, useCallback, useMemo, Suspense, Fragment, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FiCalendar, FiPlus, FiCheck, FiX, FiClock, FiGrid, FiUserCheck,
  FiChevronRight, FiChevronLeft, FiDownload, FiUsers, FiSettings, FiBarChart2,
  FiFileText, FiRefreshCw, FiAlertCircle, FiLayers, FiActivity, FiBriefcase,
  FiInfo, FiInbox, FiLoader, FiChevronDown, FiPauseCircle, FiPlay,
  FiMoreVertical, FiEye, FiRotateCw,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import LeaveRequestTracker from '@/components/LeaveRequestTracker';
import { normalizeLeaveBalances } from '@/lib/leave-balance-rules';
import { filterLeaveTypesForEmployee } from '@/lib/leave-type-resolver-client';

/* ── Types ── */
interface LeaveRequest {
  id: string; startDate: string; endDate: string; reason?: string | null;
  status: string; halfDay: boolean; comments?: string | null; halfDaySlot?: string | null;
  employee?: { id: string; firstName: string; lastName: string; employeeId: string; avatar?: string | null; department?: { name: string } | null; userId?: string | null };
  leaveType?: { id: string; name: string; code: string };
  employeeId: string; leaveTypeId: string;
  currentApproverId?: string | null; workflowStage?: string | null;
  appliedByHR?: boolean;
  createdAt?: string | null;
  // Hold · Propose-dates flows (server annotates these from the runtime columns)
  proposedHoldDates?: {
    startDate?: string; endDate?: string; proposedBy?: string | null; prevStatus?: string;
    note?: string | null; counterTo?: { startDate?: string; endDate?: string } | null;
  } | null;
  holdComments?: string | null;
}
interface LeaveBalance { id: string; total: number; used: number; remaining: number; year: number; leaveType: { id: string; name: string; code: string }; }
interface LeaveType { id: string; name: string; code: string; defaultDays: number; isPaid: boolean; }
interface Employee {
  id: string; employeeId: string; firstName: string; lastName: string; employeeStatus?: string;
  dateOfJoining?: string | null; dateOfConfirmation?: string | null; employeeType?: string | null; gender?: string | null;
  leaveBalances?: LeaveBalance[]; reportingManager?: { id: string; firstName: string; lastName: string } | null; leavePolicyId?: string | null;
  department?: { id: string; name: string } | null; departmentId?: string | null;
  branchId?: string | null;
}
interface Holiday { id: string; name: string; date: string; type?: string }

/* ── Helpers ── */
function isActiveProbation(emp: Employee | null) {
  if (!emp?.employeeStatus?.toLowerCase().includes('probation') || !emp.dateOfJoining) return false;
  const end = new Date(emp.dateOfJoining); end.setMonth(end.getMonth() + 6);
  return end.getTime() > Date.now();
}

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function formatDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: '2-digit' });
}

function getDaysBetween(start: string, end: string, holidayDates: Set<string> = new Set()) {
  const startDate = (start || '').split('T')[0]; const endDate = (end || '').split('T')[0];
  const s = new Date(`${startDate}T00:00:00Z`); const e = new Date(`${endDate}T00:00:00Z`);
  if (isNaN(s.getTime()) || isNaN(e.getTime())) return 0;
  let count = 0; const cursor = new Date(s.getTime()); let guard = 0;
  while (cursor <= e && guard < 4000) {
    guard++; const dow = cursor.getUTCDay(); const dateStr = cursor.toISOString().split('T')[0];
    if (dow !== 0 && dow !== 6 && !holidayDates.has(dateStr)) count++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

function ticketCode(id: string, createdAt?: string | null) {
  const d = createdAt ? new Date(createdAt) : new Date();
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const tail = (id || '').replace(/[^a-z0-9]/gi, '').slice(-3).toUpperCase().padStart(3, '0');
  return `LR-${yy}${mm}-${tail}`;
}

function appliedShort(d?: string | null) {
  if (!d) return '';
  const dt = new Date(d);
  return `Applied ${dt.getDate()} ${dt.toLocaleDateString('en-US', { month: 'short' })}`;
}

function fmtNum(n: number) {
  if (Number.isInteger(n)) return String(n);
  return Number(n.toFixed(2)).toString();
}

function fmtRange(start?: string | null, end?: string | null) {
  if (!start) return '—';
  const s = new Date(start); const e = new Date(end || start);
  if (s.getTime() === e.getTime()) return formatDate(start);
  return `${s.getDate()} ${s.toLocaleDateString('en-US', { month: 'short' })} – ${formatDate(end)}`;
}

/* ── Status pill styling (matches reference) ── */
function getStatusPill(status: string) {
  const s = (status || '').toLowerCase();
  const map: Record<string, { bg: string; text: string; dot: string; label: string }> = {
    pending: { bg: 'bg-amber-50 border-amber-200', text: 'text-amber-700', dot: 'bg-amber-500', label: 'Pending' },
    approved: { bg: 'bg-emerald-50 border-emerald-200', text: 'text-emerald-700', dot: 'bg-blue-500', label: 'Approved' },
    // Per-day partial approval: manager approved some days, rejected others.
    partially_approved: { bg: 'bg-violet-50 border-violet-300', text: 'text-violet-700', dot: 'bg-violet-600', label: 'Partially Approved' },
    rejected: { bg: 'bg-red-50 border-red-200', text: 'text-red-700', dot: 'bg-red-500', label: 'Rejected' },
    cancelled: { bg: 'bg-slate-100 border-slate-200', text: 'text-slate-600', dot: 'bg-slate-400', label: 'Cancelled' },
    on_hold: { bg: 'bg-violet-50 border-violet-200', text: 'text-violet-700', dot: 'bg-violet-500', label: 'On Hold' },
    cancel_requested: { bg: 'bg-orange-50 border-orange-200', text: 'text-orange-700', dot: 'bg-orange-500', label: 'Cancel Requested' },
    // BUG_263 fix: withdrawn requests keep their own status (previously the
    // server mapped withdrawal to 'cancelled')
    withdrawn: { bg: 'bg-slate-100 border-slate-300', text: 'text-slate-700', dot: 'bg-slate-500', label: 'Withdrawn' },
  };
  return map[s] || { bg: 'bg-slate-50 border-slate-200', text: 'text-slate-600', dot: 'bg-slate-400', label: status };
}

/* ── Leave-type color theme (CL=emerald, SL=indigo-blue, EL=amber, C-Off=teal, ML=pink, LOP=red, etc.) ── */
type LeaveTheme = { color: string; soft: string };
function getLeaveTheme(code?: string, name?: string): LeaveTheme {
  const c = (code || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (c.includes('c-off') || c.includes('coff') || c.includes('comp') || n.includes('compensatory')) return { color: '#14b8a6', soft: '#f0fdfa' };
  if (c === 'cl' || c.startsWith('cl') || n.includes('casual')) return { color: '#10b981', soft: '#ecfdf5' };
  if (c === 'sl' || c.startsWith('sl') || n.includes('sick')) return { color: '#4f6bf6', soft: '#eef2ff' };
  if (c === 'el' || c.startsWith('el') || n.includes('earned')) return { color: '#f59e0b', soft: '#fffbeb' };
  if (c === 'ml' || c.startsWith('ml') || n.includes('maternity')) return { color: '#ec4899', soft: '#fdf2f8' };
  if (c === 'pl' || c.startsWith('pl') || n.includes('paternity')) return { color: '#8b5cf6', soft: '#f5f3ff' };
  if (c.includes('lop') || n.includes('loss of pay')) return { color: '#ef4444', soft: '#fef2f2' };
  return { color: '#64748b', soft: '#f1f5f9' };
}

function typePolicyNote(code?: string, name?: string, total?: number) {
  const c = (code || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (c.includes('c-off') || c.includes('coff') || c.includes('comp') || n.includes('compensatory')) return `Expires 31-Dec-${new Date().getFullYear()}`;
  if (c === 'cl' || c.startsWith('cl') || n.includes('casual')) return total && total > 0 ? `${(total / 12).toFixed(3)} credited monthly` : 'Casual leave';
  if (c === 'sl' || c.startsWith('sl') || n.includes('sick')) return 'Medical cert. if > 3 days';
  if (c === 'el' || c.startsWith('el') || n.includes('earned')) return '1.75 per 20 days worked';
  if (c === 'ml' || n.includes('maternity')) return '26 weeks · eligible';
  if (c === 'pl' || n.includes('paternity')) return 'Eligible';
  if (c.includes('lop') || n.includes('loss of pay')) return 'Unpaid · feeds payroll';
  return '';
}

function initialsOf(name: string) {
  return (name || '').split(' ').map(p => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
}

function avatarHue(name: string) {
  return ([...(name || '')].reduce((a, ch) => a + ch.charCodeAt(0), 0) * 37) % 360;
}

function avatarBgStyle(name: string) {
  const h = avatarHue(name);
  return { background: `oklch(0.93 0.05 ${h})`, color: `oklch(0.42 0.12 ${h})` };
}

/* ── Component ── */
function LeavePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isAdmin = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(user?.role || '');
  const isManager = user?.role === 'manager' || isAdmin;
  // ─── BGV view-only restriction (2026-12) ───
  // Employees whose background verification is still in process can VIEW
  // Leave & Attendance only — no applying, cancelling or editing.
  const bgvViewOnly = user?.employee?.bgvAccessRestricted === true;
  const actionParam = searchParams.get('action');
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const selectedTenantId = useCompanyContextStore(s => s.selectedTenantId);
  const selectedCompanyId = useCompanyContextStore(s => s.selectedCompanyId);
  const ownCompany = useCompanyContextStore(s => s.ownCompany);

  // ─── Proxy status: fetched for ALL users (not just non-managers) so we
  // can show WHY the Team tab is visible and detect when a manager is also
  // an active proxy. Non-managers see the Team tab ONLY when this returns
  // isActive: true. When the proxy delegation is disabled, the proxy person
  // loses the Team tab immediately (on next fetch / page focus). ───
  const [proxyStatus, setProxyStatus] = useState<{
    isActive: boolean;
    delegations: Array<{
      delegationId: string;
      approverName: string;
      approverUserId: string;
      activationReason: string;
      pendingRequests: number;
    }>;
  }>({ isActive: false, delegations: [] });

  // Fetch proxy status — runs for all users. Also re-fetches when the page
  // regains focus (so toggling the proxy in another tab is reflected immediately).
  useEffect(() => {
    let cancelled = false;
    const fetchProxyStatus = async () => {
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
        const r = await fetch('/api/leave/my-proxy-status', {
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        });
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled) setProxyStatus(d);
      } catch { /* non-fatal */ }
    };
    fetchProxyStatus();
    // Re-fetch when the page regains focus (user switched back from the
    // approval-workflows tab where they may have toggled the proxy)
    const onFocus = () => fetchProxyStatus();
    window.addEventListener('focus', onFocus);
    return () => { cancelled = true; window.removeEventListener('focus', onFocus); };
  }, []);

  // The Team tab is visible to managers/admins OR active proxies.
  // When proxyStatus.isActive is false (delegation disabled / expired /
  // approver not on leave / escalation matrix not exceeded), the proxy person does NOT
  // see the Team tab. Managers always see it (for their own team).
  const canSeeTeamTab = isManager || proxyStatus.isActive;

  // Determine WHY the Team tab is visible (for the indicator badge).
  // Bug fix: previously this showed ONLY "Manager" when the user was a
  // manager — hiding the fact that they were ALSO an active proxy. Now we
  // show both roles when applicable (e.g. "Manager · Proxy for Vardhani").
  const teamTabReason: string | null = (() => {
    const parts: string[] = [];
    if (isManager) parts.push('Manager');
    if (proxyStatus.isActive) {
      const proxyNames = proxyStatus.delegations.map(d => d.approverName).join(', ');
      parts.push(`Proxy for ${proxyNames}`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  })();

  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [allLeaveRequests, setAllLeaveRequests] = useState<LeaveRequest[]>([]); // team-wide (manager/admin)
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalance[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'my' | 'team' | 'admin'>('my');
  const [teamCalendar, setTeamCalendar] = useState<{ team: any[]; leaves: any[]; byDate: Record<string, number[]> } | null>(null);
  const [onLeaveTodayCount, setOnLeaveTodayCount] = useState(0);
  // Lifted state so the header "Team Leave" button can expand + scroll to the table
  const [showTeamLeaves, setShowTeamLeaves] = useState(false);

  // Switch to team tab, expand the team leaves table, and smooth-scroll to it
  const goTeamLeaves = useCallback(() => {
    setActiveTab('team');
    setShowTeamLeaves(true);
    // Wait for the tab + table to render before scrolling
    requestAnimationFrame(() => {
      setTimeout(() => {
        document.getElementById('team-leaves-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    });
  }, []);
  // BUG FIX: fetch policies so we can filter leave types to only those
  // assigned to the employee (not ALL active leave types)
  const [leavePolicies, setLeavePolicies] = useState<any[]>([]);
  // BUG FIX: fetch mappings (LeaveTypePolicyMapping) for the 3-source filter
  const [leaveMappings, setLeaveMappings] = useState<any[]>([]);
  // BUG FIX: fetch employee's directly-assigned policy IDs (Source 1 of the
  // 3-source filter — same as Apply Leave page)
  const [empLeavePolicyIds, setEmpLeavePolicyIds] = useState<string[]>([]);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const headers = getAuthHeaders();
      const sq = scopeQuery();
      const effectiveViewSelf = !isAdmin;
      const viewParamStr = effectiveViewSelf ? '&view=self' : '';
      const [leaveRes, empRes, holRes] = await Promise.all([
        fetch(`/api/leave?limit=100${sq ? `&${sq}` : ''}${viewParamStr}`, { headers }),
        fetch(`/api/employees?limit=1&own=1&includePhotos=0${sq ? `&${sq}` : ''}`, { headers }),
        fetch(`/api/holidays${sq ? `?${sq}` : ''}`, { headers }).catch(() => null),
      ]);
      if (leaveRes.ok) {
        const data = await leaveRes.json();
        // BUG FIX: Deduplicate leave requests by ID — the API may return
        // duplicate rows due to JOINs (e.g., multiple balance rows per request).
        const seen = new Set<string>();
        const deduped = (data.leaveRequests || []).filter((r: LeaveRequest) => {
          if (seen.has(r.id)) return false;
          seen.add(r.id);
          return true;
        });
        setLeaveRequests(deduped);
        setAllLeaveRequests(deduped);
      }
      // ─── Fetch proxy pending requests: if the user is an active proxy,
      // also fetch pending requests assigned to the approver they're
      // proxying for. These appear in the Team tab so the proxy can
      // approve/reject them. ───
      // Bug fix: previously the client filter compared `r.currentApproverId
      // === del.approverUserId` (the ORIGINAL approver's userId). But for
      // 'sla_timeout' and 'always' activation conditions, the workflow
      // substitutes the proxy at submission time — so currentApproverId is
      // set to the PROXY's userId, not the approver's. The old filter never
      // matched for those cases. Now we accept requests where
      // currentApproverId matches EITHER the approver's userId (for
      // 'on_leave' delegations where the proxy hasn't been substituted yet)
      // OR the proxy's own userId (= scope.userId, since the main fetch's
      // OR clause already includes {currentApproverId: own.userId} — but
      // we re-check here to be safe for the case where the main fetch
      // returned the request under the employeeId clause instead).
      if (proxyStatus.isActive) {
        for (const del of proxyStatus.delegations) {
          try {
            const proxyRes = await fetch(`/api/leave?status=pending&limit=50${sq ? `&${sq}` : ''}`, { headers }).catch(() => null);
            if (proxyRes?.ok) {
              const proxyData = await proxyRes.json();
              const proxyPending = (proxyData.leaveRequests || []).filter(
                (r: LeaveRequest) =>
                  r.currentApproverId === del.approverUserId ||
                  r.currentApproverId === user?.id
              );
              // Merge with existing allLeaveRequests (dedup by id)
              setAllLeaveRequests(prev => {
                const seen = new Set(prev.map(r => r.id));
                const newOnes = proxyPending.filter((r: LeaveRequest) => !seen.has(r.id));
                return [...prev, ...newOnes];
              });
            }
          } catch { /* non-fatal */ }
        }
      }
      // Fetch accurate count of employees on leave today (avoids truncation issues with limit=100)
      const onLeaveRes = await fetch(`/api/leave?onLeaveToday=1${sq ? `&${sq}` : ''}`, { headers }).catch(() => null);
      if (onLeaveRes?.ok) {
        const onLeaveData = await onLeaveRes.json().catch(() => ({}));
        setOnLeaveTodayCount(onLeaveData?.onLeaveToday || 0);
      }
      if (empRes.ok) {
        const empData = await empRes.json();
        let myEmp = empData.employees?.find((e: { id: string; email: string; userId?: string }) =>
          (user?.employee?.id && e.id === user.employee.id) || e.email === user?.email || e.userId === user?.id
        ) || null;
        let balanceData: any = null;
        try {
          const balRes = await fetch(`/api/leave/balance?limit=50${sq ? `&${sq}` : ''}`, { headers }).catch(() => null);
          if (balRes?.ok) balanceData = await balRes.json();
        } catch {}
        if (!myEmp && balanceData?.balances?.length > 0 && (user?.employee?.id || user?.id)) {
          myEmp = {
            id: user?.employee?.id || '',
            employeeId: user?.employee?.employeeId || '',
            firstName: user?.employee?.firstName || user?.name?.split(' ')[0] || 'Employee',
            lastName: user?.employee?.lastName || user?.name?.split(' ').slice(1).join(' ') || '',
            employeeStatus: (user?.employee as any)?.status,
            dateOfJoining: null, gender: null,
          } as Employee;
        }
        if (myEmp) {
          setEmployee(myEmp);
          // BUG FIX: Fetch employee's directly-assigned policies (Source 1)
          // — same as Apply Leave page. Without this, the dashboard misses
          // leave types from policies directly assigned to the employee.
          try {
            const empPolRes = await fetch(`/api/employees/${myEmp.id}/policies`, { headers });
            if (empPolRes.ok) {
              const empPolData = await empPolRes.json();
              const empPol = empPolData.data?.employee || {};
              const raw = empPol.leavePolicyIds || empPol.leavePolicyId;
              const ids = typeof raw === 'string' ? JSON.parse(raw) : (Array.isArray(raw) ? raw : (raw ? [raw] : []));
              setEmpLeavePolicyIds(ids);
            }
          } catch { /* non-fatal */ }
          const probation = isActiveProbation(myEmp);
          const currentBalances = balanceData?.balances || myEmp.leaveBalances || [];
          const normalizedBalances = normalizeLeaveBalances(currentBalances as LeaveBalance[], { gender: myEmp.gender || balanceData?.gender, probation });
          setLeaveBalances(normalizedBalances);
        }
        const ltRes = await fetch(`/api/leave-types?limit=50${sq ? `&${sq}` : ''}`, { headers }).catch(() => null);
        if (ltRes?.ok) {
          const ltData = await ltRes.json();
          setLeaveTypes((ltData.data || []).filter((lt: any) => lt.status === 'active' || lt.status === undefined).map((lt: any) => ({
            id: lt.id, name: lt.name, code: lt.code, defaultDays: lt.defaultDays || 0, isPaid: lt.isPaid ?? true,
          })));
        }
        // Entitlement now comes from the leave type's defaultDays (no rule fetch needed).
        // BUG FIX: fetch policies so we can filter leave types to only those
        // assigned to the employee via Policy.leaveTypeIds
        const polRes = await fetch(`/api/policies?category=leave&limit=100${sq ? `&${sq}` : ''}`, { headers }).catch(() => null);
        if (polRes?.ok) {
          const polData = await polRes.json();
          setLeavePolicies(polData.data || polData.policies || []);
        }
        // BUG FIX: fetch LeaveTypePolicyMapping for the 3-source filter (same as Apply Leave)
        const mapRes2 = await fetch(`/api/leave-type-policy-mappings?includeInactive=1${sq ? `&${sq}` : ''}`, { headers }).catch(() => null);
        if (mapRes2?.ok) {
          const mapData2 = await mapRes2.json();
          setLeaveMappings(mapData2.data || []);
        }
      }
      if (holRes?.ok) {
        const holData = await holRes.json();
        setHolidays(holData.data || []);
      }
      // Fetch team calendar for current month (managers/admins)
      if (isManager) {
        const now = new Date();
        const monthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        try {
          const calRes = await fetch(`/api/leave/team-calendar?month=${monthStr}${sq ? `&${sq}` : ''}`, { headers }).catch(() => null);
          if (calRes?.ok) {
            const calData = await calRes.json();
            setTeamCalendar({ team: calData.team || [], leaves: calData.leaves || [], byDate: calData.byDate || {} });
          }
        } catch {}
      }
    } catch (err) { console.error(err); toast.error('Failed to load leave data'); }
    finally { setLoading(false); }
  }, [user?.email, scopeQuery, selectedTenantId, selectedCompanyId, isAdmin, isManager]);

  useEffect(() => { queueMicrotask(() => fetchData()); }, [fetchData]);
  useEffect(() => { if (actionParam === 'apply' && !bgvViewOnly) router.push('/leave/apply'); }, [actionParam, router, bgvViewOnly]);

  const blocked = isActiveProbation(employee);
  const order = ['casual leave', 'sick leave', 'earned leave', 'compensatory off', 'comp off', 'maternity leave', 'paternity leave', 'personal leave', 'loss of pay'];

  // BUG FIX: Use the SAME 3-source leave type resolver as the Apply Leave page
  // (Source 1: employee's assigned policies, Source 2: scope-based policy matching,
  // Source 3: LeaveTypePolicyMapping rows). This ensures the dashboard shows
  // exactly the same leave types as /leave/apply.
  const effectiveBalances = useMemo(() => {
    // Bug fix: if the API returns balances but ALL have total=0 (no real
    // LeaveBalance records in the DB), fall through to the synthetic
    // balances created from the leave type's defaultDays. Previously,
    // even 0-value API balances passed the length > 0 check and the
    // cards showed 0/0 instead of the configured entitlement.
    if (leaveBalances.length > 0 && leaveBalances.some(b => (b.total || 0) > 0)) return leaveBalances;

    // Filter leave types using the shared resolver (same as Apply Leave page)
    const filteredTypes = filterLeaveTypesForEmployee(
      leaveTypes, employee, leavePolicies, leaveMappings, empLeavePolicyIds
    );

    return filteredTypes.map(lt => {
      const entitled = lt.defaultDays || 0;
      const year = new Date().getFullYear();
      const taken = leaveRequests
        .filter(l => l.leaveTypeId === lt.id && (l.status === 'approved' || l.status === 'pending') && new Date(l.startDate).getFullYear() === year)
        .reduce((sum, l) => {
          if ((l as any).chargeableDays != null) return sum + Number((l as any).chargeableDays);
          if (l.halfDay) return sum + 0.5;
          return sum + getDaysBetween(l.startDate, l.endDate, new Set());
        }, 0);
      return {
        id: `synthetic-${lt.id}`,
        leaveTypeId: lt.id,
        leaveType: { id: lt.id, name: lt.name, code: lt.code },
        year,
        total: blocked ? 0 : entitled,
        used: taken,
        remaining: blocked ? 0 : Math.max(0, entitled - taken),
        carryForward: 0,
      } as LeaveBalance;
    });
  }, [leaveBalances, leaveTypes, blocked, leaveRequests, leavePolicies, leaveMappings, empLeavePolicyIds, employee]);

  const sortedBalances = useMemo(() => effectiveBalances.slice().sort((a, b) => {
    const ai = order.indexOf(a.leaveType?.name?.toLowerCase() || ''); const bi = order.indexOf(b.leaveType?.name?.toLowerCase() || '');
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  }), [effectiveBalances]);
  const cardBalances = sortedBalances.slice(0, 5);

  const pendingDaysFor = useCallback((leaveTypeId: string) => {
    const year = new Date().getFullYear();
    return leaveRequests
      .filter(l => l.status === 'pending' && l.leaveTypeId === leaveTypeId && new Date(l.startDate).getFullYear() === year)
      .reduce((s, l) => s + (l.halfDay ? 0.5 : getDaysBetween(l.startDate, l.endDate, new Set())), 0);
  }, [leaveRequests]);

  // Total available excludes maternity/paternity (like the design)
  const totalAvailable = useMemo(() => sortedBalances
    .filter(b => !/maternity|paternity/i.test(b.leaveType?.name || ''))
    .reduce((s, b) => s + (blocked ? 0 : Math.max(0, (b.total || 0) - (b.used || 0) - pendingDaysFor(b.leaveType.id))), 0),
    [sortedBalances, blocked, pendingDaysFor]);

  const greeting = new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening';
  const pendingCount = leaveRequests.filter(l => l.status === 'pending').length;
  const companyName = ownCompany?.name || user?.company?.name || user?.tenant?.name || 'your company';

  return (
    <div className="space-y-6">
      {bgvViewOnly && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
          <h2 className="font-bold text-amber-800">BGV In Progress — View-Only Access</h2>
          <p className="mt-1 text-sm text-amber-700">Your background verification is still in process. You can view your leave records, balances and attendance, but editing is disabled. Full employee access is enabled automatically once your BGV is approved and passed.</p>
        </div>
      )}
      {/* Page header — portal replica
          BUG FIX: admin tab doesn't show the page title/subtitle — the HRView
          component has its own section titles (Module set-up, Department overview, etc.) */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          {activeTab !== 'admin' && (
            <>
              <p className="text-xs font-medium text-slate-400 mb-1.5">Home › Leave › Dashboard</p>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900 leading-tight">
                {activeTab === 'team' ? 'Team Leave Dashboard' : 'Leave Dashboard'}
              </h1>
              <p className="text-sm text-slate-500 mt-1.5">
                {activeTab === 'team'
                  ? `${pendingCount} request${pendingCount === 1 ? '' : 's'} waiting for your approval`
                  : `Good ${greeting}, ${user?.name?.split(' ')[0] || 'there'} — you have ${fmtNum(totalAvailable)} days of leave available.`}
              </p>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* "Configuring for" card — blue */}
          <div className="hidden md:flex items-center gap-2.5 bg-blue-50 border border-blue-100 rounded-xl px-4 py-2.5">
            <FiLayers className="w-5 h-5 text-blue-600" />
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-400">Configuring for</p>
              <p className="text-[13.5px] font-bold text-blue-700 truncate max-w-[200px]">{companyName}</p>
            </div>
          </div>
          {/* RBAC: the "Reports" button (and the redirect to /leave/reports/*)
              is restricted to HR/Admin/tenant_admin OR users with an explicit
              leave→view RBAC grant. A plain manager no longer sees this
              button — and even if they hit the URL directly, the report pages
              themselves guard with <RoleAccessGuard> so they get an
              "Access Restricted" screen instead of being redirected into the
              reports. This is the "Download Reports should not redirect
              unauthorized users" fix. */}
          {isAdmin && (
            <button
              onClick={() => router.push('/leave/reports')}
              className="inline-flex items-center gap-1.5 h-[38px] px-4 rounded-[9px] border border-slate-200 bg-white text-slate-700 text-[13.5px] font-semibold hover:bg-slate-50"
            >
              <FiFileText className="w-4 h-4" /> Leave Reports
            </button>
          )}
          {canSeeTeamTab && (
            <button
              onClick={goTeamLeaves}
              className="inline-flex items-center gap-1.5 h-[38px] px-4 rounded-[9px] border border-emerald-200 bg-emerald-50 text-emerald-700 text-[13.5px] font-semibold hover:bg-emerald-100"
            >
              <FiUsers className="w-4 h-4" /> Team Leave
            </button>
          )}
          {!bgvViewOnly && (
          <button
            onClick={() => router.push(isAdmin ? '/leave/apply-by-hr' : '/leave/apply')}
            className="inline-flex items-center gap-1.5 h-[38px] px-4 rounded-[9px] bg-blue-600 hover:bg-blue-700 text-white text-[13.5px] font-semibold shadow-sm shadow-blue-600/30"
          >
            <FiPlus className="w-4 h-4" /> {isAdmin ? 'Apply on behalf' : 'Apply leave'}
          </button>
          )}
        </div>
      </div>

      {/* Role-based tabs — Team tab visible to managers/admins OR active proxies */}
      {canSeeTeamTab && (
        <div className="border-b border-slate-200">
          <div className="flex gap-1">
            <button onClick={() => setActiveTab('my')} className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${activeTab === 'my' ? 'border-blue-500 text-emerald-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
              <FiGrid className="w-4 h-4" /> My Leave
            </button>
            <button onClick={() => setActiveTab('team')} className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${activeTab === 'team' ? 'border-blue-500 text-emerald-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
              <FiUsers className="w-4 h-4" /> Team {pendingCount > 0 && <span className="ml-1 px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded-full text-[10px] font-bold">{pendingCount}</span>}
              {teamTabReason && (
                <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold ${teamTabReason === 'Manager' ? 'bg-blue-50 text-blue-600 border border-blue-200' : 'bg-blue-50 text-blue-600 border border-blue-200'}`}>
                  {teamTabReason}
                </span>
              )}
            </button>
            {isAdmin && (
              <button onClick={() => setActiveTab('admin')} className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${activeTab === 'admin' ? 'border-blue-500 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
                <FiSettings className="w-4 h-4" /> Administration
              </button>
            )}
          </div>
        </div>
      )}

      {/* My Leave tab (Employee / Manager self view) */}
      {activeTab === 'my' && (
        <EmployeeView
          loading={loading}
          leaveRequests={isAdmin ? leaveRequests.filter(l => l.employeeId === employee?.id || l.employee?.userId === user?.id) : leaveRequests}
          cardBalances={cardBalances}
          leaveTypes={leaveTypes}
          employee={employee}
          holidays={holidays}
          blocked={blocked}
          pendingDaysFor={pendingDaysFor}
          onApply={(code) => router.push(`/leave/apply${code ? `?type=${code}` : ''}`)}
          onCancelled={fetchData}
          scopeQuery={scopeQuery()}
          viewOnly={bgvViewOnly}
        />
      )}

      {/* Team tab (Manager / active proxy view) */}
      {activeTab === 'team' && canSeeTeamTab && (
        <ManagerView
          loading={loading}
          // Bug fix: exclude the manager's OWN leave requests from the Team tab.
          // Previously the main fetch used view=self which returns
          //   where.OR = [{employeeId: own}, {currentApproverId: own.userId, status:'pending'}]
          // — the first clause includes the manager's own leaves, which then
          // surfaced in the "Approve Hold & Cancellation Requests" table
          // (manager seeing their own leave as something to approve). Now we
          // filter those out by employeeId so the Team tab only shows leaves
          // the manager/proxy needs to ACT on (not their own).
          leaveRequests={allLeaveRequests.filter(
            (r) => r.employeeId !== employee?.id
          )}
          leaveTypes={leaveTypes}
          holidays={holidays}
          teamCalendar={teamCalendar}
          onCancelled={fetchData}
          onLeaveTodayCount={onLeaveTodayCount}
          showTeamLeaves={showTeamLeaves}
          setShowTeamLeaves={setShowTeamLeaves}
        />
      )}

      {/* Admin tab (HR view) */}
      {activeTab === 'admin' && isAdmin && (
        <HRView loading={loading} leaveRequests={allLeaveRequests} leaveTypes={leaveTypes} onLeaveTodayCount={onLeaveTodayCount} />
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   EMPLOYEE VIEW — 5 balance cards + tracker + table + side panel
   ════════════════════════════════════════════════════════════════════ */
function EmployeeView({
  loading, leaveRequests, cardBalances, leaveTypes, employee, holidays, blocked, pendingDaysFor, onApply, onCancelled, scopeQuery, viewOnly,
}: {
  loading: boolean;
  leaveRequests: LeaveRequest[];
  cardBalances: LeaveBalance[];
  leaveTypes: LeaveType[];
  employee: Employee | null;
  holidays: Holiday[];
  blocked: boolean;
  pendingDaysFor: (id: string) => number;
  onApply: (code?: string) => void;
  onCancelled: () => void;
  scopeQuery: string;
  viewOnly?: boolean;
}) {
  return (
    <>
      {/* Two-column layout: left = tracker + table; right = summary + team + holidays */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] gap-4 items-start">
        {/* Left column */}
        <div className="flex flex-col gap-4 min-w-0">
          <LeaveRequestTracker
            leaveRequests={leaveRequests}
            employee={employee ? { id: employee.id, reportingManager: employee.reportingManager || null } : null}
            onCancelled={onCancelled}
            viewOnly={viewOnly}
          />
          <LeaveStatusTable
            requests={leaveRequests}
            loading={loading}
            holidays={holidays}
            onApply={onApply}
            onCancelled={onCancelled}
            viewOnly={viewOnly}
          />
        </div>

        {/* Right column */}
        <MyLeaveSummaryPanel leaveRequests={leaveRequests} employee={employee} holidays={holidays} />
      </div>
    </>
  );
}

/* ── Balance Card (5-card row, colored top border + Apply button) ── */
function BalanceCard({ balance: lb, blocked, pending, onApply }: { balance: LeaveBalance; blocked: boolean; pending: number; onApply: (code?: string) => void }) {
  const theme = getLeaveTheme(lb.leaveType?.code, lb.leaveType?.name);
  const total = blocked ? 0 : (lb.total || 0);
  const used = blocked ? 0 : (lb.used || 0);
  const available = Math.max(0, total - used - pending);
  const usedPct = total > 0 ? Math.min((used / total) * 100, 100) : 0;
  const pendingPct = total > 0 ? Math.min((pending / total) * 100, 100 - usedPct) : 0;
  const note = typePolicyNote(lb.leaveType?.code, lb.leaveType?.name, total);
  const code = (lb.leaveType?.code || lb.leaveType?.name || 'L').slice(0, 5).toUpperCase();

  return (
    <div className="relative bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden px-3.5 py-3.5 transition-all hover:shadow-md hover:-translate-y-px">
      {/* colored 3px top border */}
      <div className="absolute inset-x-0 top-0 h-[3px]" style={{ background: theme.color }} />
      <div className="flex items-center gap-2 mb-2.5">
        <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-md" style={{ color: theme.color, background: theme.soft }}>{code}</span>
        <span className="text-xs font-semibold text-slate-500 truncate flex-1" title={lb.leaveType.name}>{lb.leaveType.name}</span>
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-2xl font-extrabold tracking-tight text-slate-900 leading-none">{fmtNum(available)}</span>
        <span className="text-xs font-semibold text-slate-400">/ {fmtNum(total)} days</span>
      </div>
      {/* progress bar: used + pending */}
      <div className="flex w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2.5 gap-0.5">
        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${usedPct}%`, background: theme.color }} />
        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pendingPct}%`, background: theme.color, opacity: 0.35 }} />
      </div>
      <div className="flex items-center gap-3 mt-2 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1"><span className="inline-block w-1.5 h-1.5 rounded-sm" style={{ background: theme.color }} /> Used {fmtNum(used)}</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-1.5 h-1.5 rounded-sm" style={{ background: theme.color, opacity: 0.35 }} /> Pending {fmtNum(pending)}</span>
      </div>
      {note && <p className="text-[11px] text-slate-400 mt-2 pt-2 border-t border-dashed border-slate-200 min-h-[28px] truncate" title={note}>{note}</p>}
      <button
        onClick={() => onApply(lb.leaveType?.code)}
        className="w-full mt-2.5 h-[31px] rounded-lg border border-slate-200 bg-white text-blue-600 text-xs font-bold hover:bg-blue-50 hover:border-blue-200 inline-flex items-center justify-center gap-1"
      >
        Apply <FiChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function BalanceCardSkeleton() {
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-3.5 animate-pulse">
      <div className="h-3 w-12 bg-slate-200 rounded mb-3" />
      <div className="h-7 w-20 bg-slate-200 rounded mb-3" />
      <div className="h-1.5 w-full bg-slate-100 rounded-full mb-2" />
      <div className="h-3 w-24 bg-slate-100 rounded mb-2" />
      <div className="h-7 w-full bg-slate-100 rounded" />
    </div>
  );
}

/* ── Leave Status Table with filter pills ── */
function LeaveStatusTable({
  requests, loading, holidays, onApply, onCancelled, viewOnly,
}: {
  requests: LeaveRequest[]; loading: boolean; holidays: Holiday[]; onApply: (code?: string) => void; onCancelled: () => void; viewOnly?: boolean;
}) {
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'approved' | 'partially_approved' | 'rejected' | 'cancelled' | 'on_hold' | 'cancel_requested'>('all');
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [suggestFor, setSuggestFor] = useState<LeaveRequest | null>(null);
  const [cancelReqFor, setCancelReqFor] = useState<LeaveRequest | null>(null);
  // Per-day cancellation: employee picks specific future days to cancel from
  // an approved leave. Only today + future days are selectable (past locked).
  const [cancelDaysFor, setCancelDaysFor] = useState<LeaveRequest | null>(null);
  // Kebab action menu: tracks which row's dropdown is open
  const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null);
  // Expandable detail row: tracks which row is expanded (for partial/cancelled day details)
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [empPage, setEmpPage] = useState(1);
  const EMP_PAGE_SIZE = 10;

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: requests.length, pending: 0, approved: 0, partially_approved: 0, rejected: 0, cancelled: 0, on_hold: 0, cancel_requested: 0 };
    for (const r of requests) {
      const s = (r.status || '').toLowerCase();
      if (s in c && s !== 'all') c[s]++;
    }
    return c;
  }, [requests]);

  const filtered = useMemo(() => (filterStatus === 'all' ? requests : requests.filter(r => r.status === filterStatus))
    .slice().sort((a, b) => new Date(b.createdAt || b.startDate).getTime() - new Date(a.createdAt || a.startDate).getTime()),
    [requests, filterStatus]);

  const empTotalPages = Math.ceil(filtered.length / EMP_PAGE_SIZE);
  const empPaginated = filtered.slice((empPage - 1) * EMP_PAGE_SIZE, empPage * EMP_PAGE_SIZE);

  const handleCancel = async (id: string) => {
    if (!confirm('Cancel this leave request? This cannot be undone.')) return;
    try {
      setCancellingId(id);
      const res = await fetch(`/api/leave/${id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ status: 'cancelled' }) });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Failed to cancel'); }
      toast.success('Leave request cancelled');
      onCancelled();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel leave');
    } finally {
      setCancellingId(null);
    }
  };

  // ── Hold · propose-dates · cancel-after-approval employee actions ──
  const handleWithdraw = async (id: string) => {
    if (!confirm('Withdraw this request? The approver will be notified.')) return;
    try {
      setWithdrawingId(id);
      const res = await fetch(`/api/leave/${id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ status: 'withdrawn' }) });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Failed to withdraw'); }
      toast.success('Request withdrawn');
      onCancelled();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to withdraw');
    } finally {
      setWithdrawingId(null);
    }
  };

  const acceptProposedDates = async (id: string) => {
    if (!confirm('Accept the proposed dates? The leave will move to the new date range.')) return;
    try {
      setAcceptingId(id);
      const res = await fetch(`/api/leave/${id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ status: 'accept_proposed_dates' }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to accept dates');
      toast.success(d.message || 'New dates accepted');
      onCancelled();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to accept dates');
    } finally {
      setAcceptingId(null);
    }
  };

  const pills: Array<{ key: typeof filterStatus; label: string }> = [
    { key: 'all', label: 'All' }, { key: 'pending', label: 'Pending' },
    { key: 'approved', label: 'Approved' }, { key: 'partially_approved', label: 'Partial' },
    { key: 'on_hold', label: 'On Hold' },
    { key: 'cancel_requested', label: 'Cancel Req.' },
    { key: 'rejected', label: 'Rejected' }, { key: 'cancelled', label: 'Cancelled' },
  ];

  const th = 'px-3 py-2.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap';

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
        <div>
          <h3 className="text-base font-medium text-slate-900">Leave status</h3>
          <p className="text-xs text-slate-500 mt-0.5">Your requests this year</p>
        </div>
        {/* Segmented filter with counts */}
        <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-slate-100 border border-slate-200">
          {pills.map(p => {
            const active = filterStatus === p.key;
            const cnt = counts[p.key];
            return (
              <button
                key={p.key}
                onClick={() => setFilterStatus(p.key)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1 ${active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {p.label}
                <span className={`text-[10px] font-bold px-1 rounded-full ${active ? 'bg-slate-100 text-slate-600' : 'text-slate-400'}`}>{cnt}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="border-b border-slate-100 bg-slate-50/40">
            <tr>
              <th className={`text-left ${th}`}>Request</th>
              <th className={`text-left ${th}`}>Type</th>
              <th className={`text-left ${th}`}>Dates</th>
              <th className={`text-right ${th}`}>Days</th>
              <th className={`text-left ${th}`}>Reason</th>
              <th className={`text-left ${th}`}>Status</th>
              <th className={`text-right ${th}`}><span className="sr-only">Action</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? Array.from({ length: 4 }).map((_, i) => (
              <tr key={i} className="animate-pulse">
                <td className="px-3 py-3.5"><div className="h-3 w-20 bg-slate-200 rounded" /></td>
                <td className="px-3 py-3.5"><div className="h-4 w-8 bg-slate-200 rounded" /></td>
                <td className="px-3 py-3.5"><div className="h-3 w-24 bg-slate-200 rounded" /></td>
                <td className="px-3 py-3.5"><div className="h-3 w-4 bg-slate-200 rounded ml-auto" /></td>
                <td className="px-3 py-3.5"><div className="h-3 w-32 bg-slate-200 rounded" /></td>
                <td className="px-3 py-3.5"><div className="h-5 w-16 bg-slate-200 rounded-full" /></td>
                <td className="px-3 py-3.5"><div className="h-3 w-10 bg-slate-200 rounded ml-auto" /></td>
              </tr>
            )) : empPaginated.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-12 text-center">
                <FiCheck className="w-9 h-9 text-emerald-400 mx-auto mb-2" />
                <p className="text-slate-500 font-medium">No {filterStatus !== 'all' ? filterStatus : ''} requests</p>
                <p className="text-xs text-slate-400 mt-1">Apply for leave to get started.</p>
              </td></tr>
            ) : empPaginated.map(lr => {
              const pill = getStatusPill(lr.status);
              const theme = getLeaveTheme(lr.leaveType?.code, lr.leaveType?.name);
              const hs = new Set(holidays.map(h => new Date(h.date).toISOString().split('T')[0]));
              const d = lr.halfDay ? 0.5 : getDaysBetween(lr.startDate, lr.endDate, hs);
              const reason = (lr.reason || '').trim() || '—';
              const sub = appliedShort(lr.createdAt || undefined);
              const isBackDated = new Date(lr.startDate) < new Date(Date.now() - 30 * 86_400_000);
              const isPending = lr.status === 'pending';
              const isOnHold = lr.status === 'on_hold';
              const proposed = lr.proposedHoldDates;
              const proposedBy = proposed?.proposedBy || (proposed?.startDate ? 'approver' : null);
              const isPartial = lr.status === 'partially_approved' && (lr as any).dayStatuses && Array.isArray((lr as any).dayStatuses);
              const hasCancelledDays = (lr as any).cancelledDays && Array.isArray((lr as any).cancelledDays) && (lr as any).cancelledDays.length > 0;
              const canExpand = isPartial || hasCancelledDays;
              return (
                <Fragment key={lr.id}>
                <tr
                  className={`hover:bg-slate-50/60 ${canExpand ? 'cursor-pointer' : ''} ${expandedRow === lr.id ? 'bg-violet-50/30' : ''}`}
                  onClick={() => canExpand && setExpandedRow(expandedRow === lr.id ? null : lr.id)}
                >
                  <td className="px-3 py-3 whitespace-nowrap">
                    <p className="text-[13px] font-mono font-bold text-slate-800">{ticketCode(lr.id, lr.createdAt)}</p>
                    {sub && <p className="text-[11px] text-slate-400 mt-0.5">{sub}</p>}
                  </td>
                  <td className="px-3 py-3">
                    <span className="inline-flex items-center font-mono text-[11px] font-bold px-2 py-0.5 rounded-md" style={{ color: theme.color, background: theme.soft }} title={lr.leaveType?.name}>
                      {(lr.leaveType?.code || lr.leaveType?.name || 'L').slice(0, 5).toUpperCase()}
                    </span>
                    {lr.appliedByHR && <span className="ml-1 text-[9px] px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 font-semibold">HR</span>}
                  </td>
                  <td className="px-3 py-3 text-sm text-slate-700 whitespace-nowrap">
                    {fmtRange(lr.startDate, lr.endDate)}
                    {lr.halfDay && <p className="text-[11px] text-slate-400 mt-0.5">{lr.halfDaySlot === 'second_half' ? 'Second half' : 'First half'}</p>}
                    {isBackDated && <span className="ml-1.5 inline-block text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold">Back-dated</span>}
                  </td>
                  <td className="px-3 py-3 text-sm text-slate-700 text-right tabular-nums whitespace-nowrap">
                    {lr.status === 'partially_approved' && (lr as any).dayStatuses && Array.isArray((lr as any).dayStatuses)
                      ? (() => {
                          const ds = (lr as any).dayStatuses as Array<{ date: string; decision: string }>;
                          const approved = ds.filter(x => x.decision === 'approved').length;
                          return <span className="text-violet-700 font-bold">{approved}/{ds.length}</span>;
                        })()
                      : fmtNum(d)}
                  </td>
                  <td className="px-3 py-3 text-sm text-slate-700 truncate max-w-[200px]" title={reason}>
                    {reason}
                    {(lr.status === 'rejected' || isOnHold) && lr.holdComments && <p className="text-[11px] text-violet-600 mt-0.5 truncate">Hold: "{lr.holdComments}"</p>}
                    {lr.status === 'rejected' && lr.comments && <p className="text-[11px] text-red-600 mt-0.5 truncate">"{lr.comments}"</p>}
                    {lr.status === 'partially_approved' && (lr as any).dayStatuses && Array.isArray((lr as any).dayStatuses) && (
                      <p className="text-[11px] text-violet-600 mt-0.5 font-medium">
                        {((lr as any).dayStatuses as any[]).filter(x => x.decision === 'approved').length}/{((lr as any).dayStatuses as any[]).length} days approved
                      </p>
                    )}
                    {(lr as any).cancelledDays && Array.isArray((lr as any).cancelledDays) && (lr as any).cancelledDays.length > 0 && (
                      <p className="text-[11px] text-slate-500 mt-0.5 font-medium">{(lr as any).cancelledDays.length} day(s) cancelled</p>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-bold border whitespace-nowrap ${pill.bg} ${pill.text}`}>
                      <span className={`inline-block w-1.5 h-1.5 rounded-full ${pill.dot}`} /> {pill.label}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap relative">
                    {/* Three-dot kebab action menu — replaces inline buttons */}
                    <button
                      onClick={(e) => { e.stopPropagation(); setMenuOpenFor(menuOpenFor === lr.id ? null : lr.id); }}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                      aria-label="Actions"
                    >
                      <FiMoreVertical className="w-4 h-4" />
                    </button>
                    {menuOpenFor === lr.id && (
                      <>
                        {/* Click-away overlay */}
                        <div className="fixed inset-0 z-40" onClick={() => setMenuOpenFor(null)} />
                        {/* Dropdown menu */}
                        <div className="absolute right-0 top-full mt-1 z-50 bg-white border border-slate-200 rounded-lg shadow-lg py-1 min-w-[200px] text-left">
                          <button
                            onClick={() => { setMenuOpenFor(null); toast('Viewing details...', { icon: 'ℹ️' }); }}
                            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <FiEye className="w-3.5 h-3.5 text-slate-400" /> View details
                          </button>
                          {isPending && !viewOnly && (
                            <button
                              onClick={() => { setMenuOpenFor(null); handleCancel(lr.id); }}
                              disabled={cancellingId === lr.id}
                              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-orange-600 hover:bg-orange-50 disabled:opacity-50"
                            >
                              <FiX className="w-3.5 h-3.5" /> {cancellingId === lr.id ? 'Cancelling…' : 'Cancel request'}
                            </button>
                          )}
                          {lr.status === 'approved' && (() => {
                            const todayStr = new Date().toISOString().split('T')[0];
                            const end = new Date(lr.endDate).toISOString().split('T')[0];
                            return end >= todayStr;
                          })() && !viewOnly && (
                            <button
                              onClick={() => { setMenuOpenFor(null); setCancelDaysFor(lr); }}
                              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-violet-600 hover:bg-violet-50"
                            >
                              <FiCalendar className="w-3.5 h-3.5" /> Cancel specific days
                            </button>
                          )}
                          {lr.status === 'approved' && !viewOnly && (
                            <button
                              onClick={() => { setMenuOpenFor(null); setCancelReqFor(lr); }}
                              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-orange-600 hover:bg-orange-50"
                            >
                              <FiX className="w-3.5 h-3.5" /> Request cancel
                            </button>
                          )}
                          {lr.status === 'partially_approved' && (() => {
                            const todayStr = new Date().toISOString().split('T')[0];
                            const end = new Date(lr.endDate).toISOString().split('T')[0];
                            return end >= todayStr;
                          })() && !viewOnly && (
                            <button
                              onClick={() => { setMenuOpenFor(null); setCancelDaysFor(lr); }}
                              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-violet-600 hover:bg-violet-50"
                            >
                              <FiCalendar className="w-3.5 h-3.5" /> Cancel specific days
                            </button>
                          )}
                          {isOnHold && !viewOnly && (
                            <>
                              <button
                                onClick={() => { setMenuOpenFor(null); handleWithdraw(lr.id); }}
                                disabled={withdrawingId === lr.id}
                                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-orange-600 hover:bg-orange-50 disabled:opacity-50"
                              >
                                <FiX className="w-3.5 h-3.5" /> {withdrawingId === lr.id ? 'Withdrawing…' : 'Withdraw'}
                              </button>
                              {proposed?.startDate && proposed?.endDate && proposedBy === 'approver' && (
                                <button
                                  onClick={() => { setMenuOpenFor(null); acceptProposedDates(lr.id); }}
                                  disabled={acceptingId === lr.id}
                                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-blue-600 hover:bg-blue-50 disabled:opacity-50"
                                >
                                  <FiCheck className="w-3.5 h-3.5" /> {acceptingId === lr.id ? 'Accepting…' : 'Accept new dates'}
                                </button>
                              )}
                              {proposed?.startDate && proposed?.endDate && proposedBy === 'approver' && (
                                <button
                                  onClick={() => { setMenuOpenFor(null); setSuggestFor(lr); }}
                                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-violet-600 hover:bg-violet-50"
                                >
                                  <FiCalendar className="w-3.5 h-3.5" /> Suggest different dates
                                </button>
                              )}
                            </>
                          )}
                          {lr.status === 'rejected' && !viewOnly && (
                            <button
                              onClick={() => { setMenuOpenFor(null); onApply(lr.leaveType?.code); }}
                              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-blue-600 hover:bg-blue-50"
                            >
                              <FiRotateCw className="w-3.5 h-3.5" /> Re-apply
                            </button>
                          )}
                          {lr.status === 'cancel_requested' && (
                            <div className="px-3.5 py-2 text-xs font-medium text-orange-600">
                              Awaiting sign-off
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </td>
                </tr>
                {isOnHold && (
                  <tr className="bg-violet-50/40">
                    <td colSpan={7} className="px-3 pb-3 -mt-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-violet-800">
                          <FiPauseCircle className="w-3.5 h-3.5" /> On hold
                          {lr.holdComments ? <span className="font-normal text-violet-700">— “{lr.holdComments}”</span> : null}
                        </span>
                        {proposed?.startDate && proposed?.endDate && proposedBy === 'approver' && (
                          <span className="text-violet-700">Approver proposed <b className="font-semibold">{fmtRange(proposed.startDate, proposed.endDate)}</b></span>
                        )}
                        {proposed?.startDate && proposed?.endDate && proposedBy === 'employee' && (
                          <span className="text-violet-700">You suggested <b className="font-semibold">{fmtRange(proposed.startDate, proposed.endDate)}</b> — waiting for the approver</span>
                        )}
                        <span className="flex-1" />
                        {proposed?.startDate && proposed?.endDate && proposedBy === 'approver' && (
                          <>
                            <button onClick={() => acceptProposedDates(lr.id)} disabled={acceptingId === lr.id} className="px-2.5 py-1 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50">
                              {acceptingId === lr.id ? 'Accepting…' : 'Accept new dates'}
                            </button>
                            <button onClick={() => setSuggestFor(lr)} className="px-2.5 py-1 rounded-md border border-violet-300 text-violet-700 font-semibold hover:bg-violet-100">
                              Suggest different dates
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {/* ─── Expandable per-day detail row for partially approved / cancelled days ───
                    Shows a clean per-day breakdown matching the reference screenshot:
                    each day with ✓ Approved or ✗ Rejected + reason, and cancelled days. */}
                {canExpand && expandedRow === lr.id && (
                  <tr className="bg-violet-50/20 border-t border-violet-100">
                    <td colSpan={7} className="px-4 py-3">
                      <div className="rounded-lg border border-violet-200/60 bg-white p-3">
                        {/* Partial approval per-day breakdown */}
                        {isPartial && (
                          <div className="mb-3">
                            <p className="text-[11px] font-bold text-violet-700 uppercase tracking-wide mb-2">Per-day approval details</p>
                            <div className="space-y-1">
                              {((lr as any).dayStatuses as any[]).map((day: any, i: number) => {
                                const dt = new Date(day.date + 'T00:00:00Z');
                                const label = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
                                const ok = day.decision === 'approved';
                                const dayReason = day.reason || (ok ? '' : lr.comments) || '';
                                return (
                                  <div key={i} className="flex items-start gap-2.5 py-1 border-b border-slate-50 last:border-b-0">
                                    <span className={`font-bold text-sm ${ok ? 'text-emerald-600' : 'text-red-500'} mt-0.5`}>{ok ? '✓' : '✗'}</span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-[13px] font-semibold text-slate-800">{label}</p>
                                      {!ok && dayReason && <p className="text-[11px] text-red-500 mt-0.5">Rejected — {dayReason}</p>}
                                      {ok && <p className="text-[11px] text-emerald-600 mt-0.5">Approved</p>}
                                    </div>
                                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                                      {ok ? 'Approved' : 'Rejected'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {/* Cancelled days breakdown */}
                        {hasCancelledDays && (
                          <div className={isPartial ? 'mt-3 pt-3 border-t border-slate-100' : ''}>
                            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">Cancelled days</p>
                            <div className="space-y-1">
                              {((lr as any).cancelledDays as any[]).map((day: any, i: number) => {
                                const dt = new Date(day.date + 'T00:00:00Z');
                                const label = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
                                const dayReason = day.reason || day.cancelReason || '';
                                return (
                                  <div key={i} className="flex items-start gap-2.5 py-1 border-b border-slate-50 last:border-b-0">
                                    <span className="font-bold text-sm text-slate-400 mt-0.5">✗</span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-[13px] font-semibold text-slate-700">{label}</p>
                                      {dayReason && <p className="text-[11px] text-slate-500 mt-0.5">{dayReason}</p>}
                                    </div>
                                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap bg-slate-100 text-slate-500 border border-slate-200">
                                      Cancelled
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Employee table pagination */}
      {empTotalPages > 1 && (
        <div className="px-4 py-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>Showing {(empPage - 1) * EMP_PAGE_SIZE + 1}–{(empPage - 1) * EMP_PAGE_SIZE + empPaginated.length} of {filtered.length}</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setEmpPage(1)} disabled={empPage === 1} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">First</button>
            <button onClick={() => setEmpPage(p => Math.max(1, p - 1))} disabled={empPage === 1} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">‹ Prev</button>
            <span className="px-2 font-bold text-slate-700">{empPage} / {empTotalPages}</span>
            <button onClick={() => setEmpPage(p => Math.min(empTotalPages, p + 1))} disabled={empPage === empTotalPages} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">Next ›</button>
            <button onClick={() => setEmpPage(empTotalPages)} disabled={empPage === empTotalPages} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">Last</button>
          </div>
        </div>
      )}
      {suggestFor && <SuggestDatesModal req={suggestFor} onClose={() => setSuggestFor(null)} onDone={onCancelled} />}
      {cancelReqFor && <CancelRequestModal req={cancelReqFor} onClose={() => setCancelReqFor(null)} onDone={onCancelled} />}
      {cancelDaysFor && <CancelDaysModal req={cancelDaysFor} onClose={() => setCancelDaysFor(null)} onDone={onCancelled} />}
    </div>
  );
}

/* ── Suggest Dates Modal (employee counter-proposal on a held leave) ── */
function SuggestDatesModal({ req, onClose, onDone }: { req: LeaveRequest; onClose: () => void; onDone: () => void }) {
  const [startDate, setStartDate] = useState(req.proposedHoldDates?.startDate?.split('T')[0] || req.startDate?.split('T')[0] || '');
  const [endDate, setEndDate] = useState(req.proposedHoldDates?.endDate?.split('T')[0] || req.endDate?.split('T')[0] || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!startDate || !endDate) { toast.error('Pick both dates'); return; }
    if (new Date(endDate) < new Date(startDate)) { toast.error('End date cannot be before the start date'); return; }
    try {
      setBusy(true);
      const res = await fetch(`/api/leave/${req.id}`, {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ status: 'counter_propose_dates', proposedDates: { startDate, endDate }, comments: note }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to send suggestion');
      toast.success(d.message || 'Suggested dates sent to the approver');
      onDone(); onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send suggestion');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-medium text-slate-900">Suggest different dates</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><FiX className="w-5 h-5" /></button>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          For your {req.leaveType?.name || 'leave'} ({fmtRange(req.startDate, req.endDate)}) — currently on hold{req.holdComments ? `: “${req.holdComments}”` : ''}.
        </p>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">From <span className="text-red-500">*</span></label>
            <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">To <span className="text-red-500">*</span></label>
            <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
          </div>
        </div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Note to the approver</label>
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Why these dates work better…" className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-3 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
          <button onClick={submit} disabled={busy} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50">
            {busy ? 'Sending…' : 'Send suggestion'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Request Cancellation Modal (employee, on an APPROVED leave) ── */
function CancelRequestModal({ req, onClose, onDone }: { req: LeaveRequest; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (reason.trim().length < 3) { toast.error('Please give a short reason'); return; }
    try {
      setBusy(true);
      const res = await fetch(`/api/leave/${req.id}`, {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ status: 'cancel_requested', comments: reason.trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to submit cancellation request');
      toast.success(d.message || 'Cancellation request submitted');
      onDone(); onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit request');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-medium text-slate-900">Request cancellation of approved leave</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><FiX className="w-5 h-5" /></button>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          {req.leaveType?.name || 'Leave'} · {fmtRange(req.startDate, req.endDate)} — the leave stays approved until the approver signs off. Balance is restored when the cancellation is approved.
        </p>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Reason <span className="text-red-500">*</span></label>
        <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} placeholder="Why do you need to cancel this approved leave?" className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-3 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Keep leave</button>
          <button onClick={submit} disabled={busy} className="px-4 py-2 rounded-lg bg-orange-600 text-white text-sm font-bold hover:bg-orange-700 disabled:opacity-50">
            {busy ? 'Submitting…' : 'Submit cancellation request'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Cancel Specific Days Modal (employee, on an APPROVED leave) ──
   The employee picks specific FUTURE days (today + later) to cancel from an
   approved/partially_approved leave. Past dates are disabled. The leave stays
   approved (with a cancelledDays array) unless ALL remaining days are
   cancelled — in which case the whole leave flips to 'cancelled'. Balance is
   restored for each cancelled working day. */
function CancelDaysModal({ req, onClose, onDone }: { req: LeaveRequest; onClose: () => void; onDone: () => void }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  // Build the full date range from the leave.
  const allDates: string[] = (() => {
    const arr: string[] = [];
    const s = new Date(req.startDate);
    const e = new Date(req.endDate);
    const c = new Date(s);
    let g = 0;
    while (c <= e && g < 400) { g++; arr.push(c.toISOString().split('T')[0]); c.setDate(c.getDate() + 1); }
    return arr;
  })();

  const todayStr = new Date().toISOString().split('T')[0];

  // Already-rejected days (from partial approval) — can't cancel those.
  const rejectedDates = new Set(
    Array.isArray((req as any).dayStatuses)
      ? ((req as any).dayStatuses as Array<{ date: string; decision: string }>).filter(d => d.decision === 'rejected').map(d => d.date)
      : []
  );

  // Already-cancelled days — show as cancelled, can't re-cancel.
  const alreadyCancelledDates = new Set(
    Array.isArray((req as any).cancelledDays)
      ? ((req as any).cancelledDays as Array<{ date: string }>).map(d => d.date)
      : []
  );

  // Cancelable dates: in range, not rejected, not already cancelled, and today/future.
  const cancelableDates = allDates.filter(d => !rejectedDates.has(d) && !alreadyCancelledDates.has(d) && d >= todayStr);

  const toggle = (date: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date); else next.add(date);
      return next;
    });
  };

  const submit = async () => {
    if (selected.size === 0) { toast.error('Select at least one day to cancel'); return; }
    try {
      setBusy(true);
      const res = await fetch(`/api/leave/${req.id}`, {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ status: 'cancel_specific_days', cancelDates: Array.from(selected), comments: comment.trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to cancel days');
      toast.success(d.message || `Cancelled ${selected.size} day(s)`);
      onDone(); onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-medium text-slate-900">Cancel specific days</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><FiX className="w-5 h-5" /></button>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          {req.leaveType?.name || 'Leave'} · {fmtRange(req.startDate, req.endDate)} — select the future day(s) you want to cancel. Past dates are locked. Balance is restored for each cancelled working day.
        </p>

        {cancelableDates.length === 0 ? (
          <div className="text-center py-8 text-sm text-slate-500">
            No future days available to cancel. All remaining days are either in the past, already cancelled, or rejected by the manager.
          </div>
        ) : (
          <>
            <div className="space-y-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 p-2 mb-3">
              {allDates.map(dateStr => {
                const d = new Date(dateStr + 'T00:00:00Z');
                const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
                const dow = d.getUTCDay();
                const isWeekend = dow === 0 || dow === 6;
                const isPast = dateStr < todayStr;
                const isRejected = rejectedDates.has(dateStr);
                const isCancelled = alreadyCancelledDates.has(dateStr);
                const isCancelable = !isPast && !isRejected && !isCancelled;
                const isSelected = selected.has(dateStr);

                return (
                  <div key={dateStr} className={`flex items-center gap-2 px-2 py-1.5 rounded-md ${isCancelled ? 'bg-slate-100' : isSelected ? 'bg-violet-50 border border-violet-200' : 'bg-slate-50'}`}>
                    <span className={`text-xs font-medium flex-1 ${isWeekend ? 'text-slate-400' : 'text-slate-700'}`}>
                      {dayLabel}{isWeekend ? ' (weekend)' : ''}
                    </span>
                    {isRejected && <span className="text-[10px] font-bold text-red-500">Rejected</span>}
                    {isCancelled && <span className="text-[10px] font-bold text-slate-400">Cancelled</span>}
                    {isPast && !isRejected && !isCancelled && <span className="text-[10px] font-bold text-slate-400">Past (locked)</span>}
                    {isCancelable && (
                      <button onClick={() => toggle(dateStr)} type="button"
                        className={`text-[10px] font-bold px-2.5 py-1 rounded transition-colors ${isSelected ? 'bg-violet-600 text-white' : 'bg-slate-200 text-slate-600 hover:bg-slate-300'}`}>
                        {isSelected ? '✓ Selected' : 'Cancel'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <p className="text-[11px] text-slate-600 mb-3">
              {selected.size} day(s) selected for cancellation.
              {selected.size > 0 && <span className="text-violet-700"> Balance will be restored for each cancelled working day.</span>}
              {selected.size === cancelableDates.length && cancelableDates.length > 0 && (
                <span className="text-orange-600 font-semibold"> — all remaining days selected: leave will be fully cancelled.</span>
              )}
            </p>

            <label className="block text-xs font-semibold text-slate-700 mb-1">Comment (optional)</label>
            <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2}
              placeholder="e.g. Project deadline moved, no longer need these days"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400 mb-3" />

            <div className="flex justify-end gap-2">
              <button onClick={onClose} className="px-3 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Keep all days</button>
              <button onClick={submit} disabled={busy || selected.size === 0}
                className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-50 inline-flex items-center gap-1.5">
                {busy ? 'Processing…' : `Cancel ${selected.size} day(s)`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ── Team Actions Table (Hold · Propose dates · Release · Cancellation sign-off) ──
   Visible to managers/HR/admins in the Team tab. Every action notifies the
   employee + everyone in the approval chain (server-side dispatch). ── */
function TeamActionsTable({ leaveRequests, onCancelled }: {
  leaveRequests: LeaveRequest[]; onCancelled: () => void;
}) {
  const [holdFor, setHoldFor] = useState<LeaveRequest | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const actionable = useMemo(() => leaveRequests
    .filter(r => ['pending', 'on_hold', 'approved', 'cancel_requested'].includes(r.status))
    .slice().sort((a, b) => new Date(b.createdAt || b.startDate).getTime() - new Date(a.createdAt || a.startDate).getTime()),
    [leaveRequests]);

  const act = async (lr: LeaveRequest, status: string, body: Record<string, unknown> = {}, successMsg?: string) => {
    try {
      setBusyId(lr.id);
      const res = await fetch(`/api/leave/${lr.id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ status, ...body }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Action failed');
      toast.success(d.message || successMsg || 'Done');
      onCancelled();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const holdInfo = (lr: LeaveRequest) => {
    const p = lr.proposedHoldDates;
    const by = p?.proposedBy || (p?.startDate ? 'approver' : null);
    if (lr.status === 'on_hold' && p?.startDate && p?.endDate) {
      return by === 'employee' ? `Suggested ${fmtRange(p.startDate, p.endDate)}` : `Proposed ${fmtRange(p.startDate, p.endDate)}`;
    }
    if (lr.status === 'on_hold') return lr.holdComments ? `Reason: ${lr.holdComments}` : 'On hold';
    if (lr.status === 'cancel_requested') return lr.comments ? `Reason: ${lr.comments}` : 'Wants to cancel';
    return '';
  };

  const btn = 'px-2.5 py-1 rounded-md text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed';
  const th = 'px-3 py-2.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap';

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          {/* BUG_257 fix: the title now describes the content (holds, date
              proposals, release and cancellation sign-off) instead of the
              vague "Team actions". */}
          <h3 className="text-base font-medium text-slate-900">Hold &amp; Cancellation Requests</h3>
          <p className="text-xs text-slate-500 mt-0.5">Hold, propose new dates, release and approve cancellations</p>
        </div>
        <span className="text-[11px] font-semibold text-slate-400">{actionable.length} actionable</span>
      </div>
      <div className="overflow-x-auto max-h-96 overflow-y-auto">
        <table className="w-full text-sm min-w-[820px]">
          <thead className="border-b border-slate-100 bg-slate-50/40 sticky top-0 z-10">
            <tr>
              <th className={`text-left ${th}`}>Employee</th>
              <th className={`text-left ${th}`}>Leave Type</th>
              <th className={`text-left ${th}`}>Dates</th>
              <th className={`text-left ${th}`}>Status</th>
              <th className={`text-left ${th}`}>Details</th>
              <th className={`text-right ${th}`}>Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {actionable.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center">
                <FiCheck className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
                <p className="text-slate-500 font-medium text-sm">Nothing needs your action right now</p>
              </td></tr>
            ) : actionable.map(lr => {
              const pill = getStatusPill(lr.status);
              const info = holdInfo(lr);
              const p = lr.proposedHoldDates;
              const by = p?.proposedBy || (p?.startDate ? 'approver' : null);
              const busy = busyId === lr.id;
              return (
                <tr key={lr.id} className="hover:bg-slate-50/60">
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <p className="text-[13px] font-semibold text-slate-800">
                      {lr.employee ? `${lr.employee.firstName} ${lr.employee.lastName}`.trim() : 'Unknown'}
                    </p>
                    <p className="text-[11px] text-slate-400">{lr.employee?.employeeId || ''}</p>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <p className="text-xs font-semibold text-slate-700">{lr.leaveType?.name || 'Leave'}</p>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <p className="text-[11px] text-slate-400">{fmtRange(lr.startDate, lr.endDate)}</p>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${pill.bg} ${pill.text}`}>
                      <span className={`inline-block w-1.5 h-1.5 rounded-full ${pill.dot}`} /> {pill.label}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-600 max-w-[220px] truncate" title={info}>{info || '—'}</td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                      {/* PENDING → Hold (optionally with proposed dates) */}
                      {lr.status === 'pending' && (
                        <button onClick={() => setHoldFor(lr)} className={`${btn} border border-violet-200 text-violet-700 hover:bg-violet-50`}>
                          <FiPauseCircle className="w-3.5 h-3.5" /> Hold
                        </button>
                      )}
                      {/* ON_HOLD → Release · Apply/Decline employee suggestion · Propose dates */}
                      {lr.status === 'on_hold' && (
                        <>
                          <button onClick={() => act(lr, 'release_hold', { comments: 'Hold released' }, 'Hold released')} disabled={busy} className={`${btn} bg-blue-600 text-white hover:bg-blue-700`}>
                            <FiPlay className="w-3.5 h-3.5" /> Release
                          </button>
                          {by === 'employee' && p?.startDate && p?.endDate && (
                            <>
                              <button onClick={() => act(lr, 'apply_counter_dates', { comments: 'Employee-suggested dates applied' }, 'Suggested dates applied')} disabled={busy} className={`${btn} bg-blue-600 text-white hover:bg-blue-700`}>
                                <FiCheck className="w-3.5 h-3.5" /> Apply
                              </button>
                              <button onClick={() => act(lr, 'decline_counter_dates', { comments: 'Suggested dates declined' }, 'Suggestion declined — leave still on hold')} disabled={busy} className={`${btn} border border-slate-200 text-slate-600 hover:bg-slate-50`}>
                                <FiX className="w-3.5 h-3.5" /> Decline
                              </button>
                            </>
                          )}
                          {by !== 'employee' && (
                            <button onClick={() => setHoldFor(lr)} className={`${btn} border border-violet-200 text-violet-700 hover:bg-violet-50`}>
                              <FiCalendar className="w-3.5 h-3.5" /> Propose dates
                            </button>
                          )}
                        </>
                      )}
                      {/* APPROVED → Hold (even on the last day) · Cancel */}
                      {lr.status === 'approved' && (
                        <>
                          <button onClick={() => setHoldFor(lr)} className={`${btn} border border-violet-200 text-violet-700 hover:bg-violet-50`}>
                            <FiPauseCircle className="w-3.5 h-3.5" /> Hold
                          </button>
                          <button onClick={() => {
                            if (!confirm(`Cancel ${lr.employee?.firstName || 'the'}'s approved leave? The balance will be restored.`)) return;
                            act(lr, 'cancelled', { comments: 'Cancelled by approver/HR' }, 'Leave cancelled — balance restored');
                          }} disabled={busy} className={`${btn} border border-red-200 text-red-600 hover:bg-red-50`}>
                            <FiX className="w-3.5 h-3.5" /> Cancel
                          </button>
                        </>
                      )}
                      {/* CANCEL_REQUESTED → Approve cancellation · Keep approved */}
                      {lr.status === 'cancel_requested' && (
                        <>
                          <button onClick={() => {
                            if (!confirm(`Approve cancellation of ${lr.employee?.firstName || 'the'}'s approved leave? Balance will be restored.`)) return;
                            act(lr, 'cancelled', { comments: 'Cancellation approved by approver' }, 'Cancellation approved — balance restored');
                          }} disabled={busy} className={`${btn} bg-orange-600 text-white hover:bg-orange-700`}>
                            <FiCheck className="w-3.5 h-3.5" /> Approve cancellation
                          </button>
                          <button onClick={() => act(lr, 'decline_cancel_request', { comments: 'Leave stays approved' }, 'Cancellation declined — leave stays approved')} disabled={busy} className={`${btn} border border-slate-200 text-slate-600 hover:bg-slate-50`}>
                            <FiX className="w-3.5 h-3.5" /> Keep approved
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Hold / Propose-dates dialog */}
      {holdFor && (
        <HoldDialog
          req={holdFor}
          intent={holdFor.status === 'on_hold' ? 'propose' : 'hold'}
          onClose={() => setHoldFor(null)}
          onDone={() => { setHoldFor(null); onCancelled(); }}
        />
      )}
    </div>
  );
}

/* ── Hold Dialog (approver: hold with mandatory reason + optional proposed dates) ── */
function HoldDialog({ req, intent, onClose, onDone }: {
  req: LeaveRequest; intent: 'hold' | 'propose'; onClose: () => void; onDone: () => void;
}) {
  const [reason, setReason] = useState(req.status === 'on_hold' ? (req.holdComments || '') : '');
  const [useDates, setUseDates] = useState(intent === 'propose');
  const [startDate, setStartDate] = useState(req.proposedHoldDates?.startDate?.split('T')[0] || '');
  const [endDate, setEndDate] = useState(req.proposedHoldDates?.endDate?.split('T')[0] || '');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (reason.trim().length < 3) { toast.error('A hold reason is required'); return; }
    if (useDates && (!startDate || !endDate)) { toast.error('Pick both proposed dates'); return; }
    if (useDates && new Date(endDate) < new Date(startDate)) { toast.error('End date cannot be before start date'); return; }
    try {
      setBusy(true);
      const res = await fetch(`/api/leave/${req.id}`, {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({
          status: 'on_hold',
          comments: reason.trim(),
          ...(useDates ? { proposedHoldDates: { startDate, endDate } } : {}),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to hold the leave');
      toast.success(d.message || 'Leave put on hold — the employee and everyone in the approval flow has been notified');
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to hold the leave');
    } finally { setBusy(false); }
  };

  const empName = req.employee ? `${req.employee.firstName} ${req.employee.lastName}`.trim() : 'this employee';
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-medium text-slate-900">
            {intent === 'propose' ? 'Propose new dates' : 'Put leave on hold'}
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><FiX className="w-5 h-5" /></button>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          {empName} · {req.leaveType?.name || 'Leave'} · {fmtRange(req.startDate, req.endDate)}
          {req.status === 'approved' ? ' (approved — holding pauses it, even on its last day)' : ''}
        </p>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Reason <span className="text-red-500">*</span></label>
        <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} placeholder="Why is this leave being held?" className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 mb-3" />
        <label className="flex items-center gap-2 cursor-pointer mb-3">
          <input type="checkbox" checked={useDates} onChange={e => setUseDates(e.target.checked)} className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
          <span className="text-sm font-semibold text-slate-700">Propose new dates to the employee</span>
        </label>
        {useDates && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">New from <span className="text-red-500">*</span></label>
                <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">New to <span className="text-red-500">*</span></label>
                <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />
              </div>
            </div>
            <p className="text-[11px] text-slate-400 mt-2">The employee can accept these dates or suggest different ones. Balance and attendance are re-computed automatically on acceptance.</p>
          </>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-3 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
          <button onClick={submit} disabled={busy} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-50">
            {busy ? 'Working…' : intent === 'propose' ? 'Propose & hold' : 'Hold leave'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── My Leave Summary Panel (right column: summary + team out + holidays) ── */
function MyLeaveSummaryPanel({ leaveRequests, employee, holidays }: { leaveRequests: LeaveRequest[]; employee: Employee | null; holidays: Holiday[] }) {
  const year = new Date().getFullYear();
  const now = new Date();
  const monthShort = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' });

  let taken = 0, pending = 0, lop = 0;
  for (const l of leaveRequests) {
    if (new Date(l.startDate).getFullYear() !== year) continue;
    const hs = new Set(holidays.map(h => new Date(h.date).toISOString().split('T')[0]));
    const days = l.halfDay ? 0.5 : getDaysBetween(l.startDate, l.endDate, hs);
    if (l.status === 'approved') {
      taken += days;
      const code = (l.leaveType?.code || '').toLowerCase();
      if (code.includes('lop') || code.includes('unpaid')) lop += days;
    } else if (l.status === 'pending') {
      pending += days;
    }
  }

  // Team on leave this week (Mon–Sun)
  const dow = now.getDay();
  const weekStart = new Date(now); weekStart.setDate(now.getDate() - ((dow + 6) % 7)); weekStart.setHours(0, 0, 0, 0);
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 6); weekEnd.setHours(23, 59, 59, 999);
  const teamOnLeaveThisWeek = leaveRequests
    .filter(l => l.status === 'approved' && l.employeeId !== employee?.id && new Date(l.startDate) <= weekEnd && new Date(l.endDate) >= weekStart)
    .map(l => ({
      id: l.id,
      name: l.employee ? `${l.employee.firstName} ${l.employee.lastName}`.trim() : 'Unknown',
      leaveTypeName: l.leaveType?.name || 'Leave',
      leaveTypeCode: l.leaveType?.code || '',
      startDate: l.startDate, endDate: l.endDate,
    }));

  const managerName = employee?.reportingManager
    ? `${employee.reportingManager.firstName} ${employee.reportingManager.lastName}`.trim()
    : null;

  const subtitleRange = `${monthShort(new Date(year, 0, 1))} – ${monthShort(now)} ${year}`;
  const weekRangeSubtitle = `${weekStart.getDate()} – ${weekEnd.getDate()} ${monthShort(weekEnd)}`;
  const dashDate = (d?: string | null) => (d ? formatDate(d) : '—');

  const upcomingHolidays = holidays
    .map(h => ({ ...h, d: new Date(h.date) }))
    .filter(h => h.d >= now)
    .sort((a, b) => a.d.getTime() - b.d.getTime())
    .slice(0, 4);

  return (
    <div className="flex flex-col gap-4">
      {/* My leave summary */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100">
          <h3 className="text-base font-medium text-slate-900">My leave summary</h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitleRange}</p>
        </div>
        <div className="px-4 pt-4 grid grid-cols-3 gap-2">
          {[
            { v: fmtNum(taken), l: 'Days taken' },
            { v: fmtNum(pending), l: 'Pending' },
            { v: fmtNum(lop), l: 'LOP days' },
          ].map(s => (
            <div key={s.l} className="text-center py-3 px-1 rounded-lg bg-slate-50 border border-slate-100">
              <p className="text-xl font-extrabold text-slate-900 leading-none">{s.v}</p>
              <p className="text-[11.5px] text-slate-500 mt-1.5">{s.l}</p>
            </div>
          ))}
        </div>
        <div className="px-5 py-4 space-y-2.5">
          <SummaryRow label="Policy" value={employee?.leavePolicyId ? 'Custom policy' : `Staff Policy ${year}`} />
          <SummaryRow label="Category" value={employee?.employeeType ? formatCategory(employee.employeeType) : 'White collar · Staff'} />
          <SummaryRow label="Approver" value={managerName || 'Reporting Manager'} />
          <SummaryRow label="Joining · Confirmation" value={`${dashDate(employee?.dateOfJoining)} · ${dashDate(employee?.dateOfConfirmation)}`} />
        </div>
      </div>

      {/* Team out this week */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100">
          <h3 className="text-base font-medium text-slate-900">Team out this week</h3>
          <p className="text-xs text-slate-500 mt-0.5">{weekRangeSubtitle}</p>
        </div>
        <div className="px-5 py-2">
          {teamOnLeaveThisWeek.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">No team members on leave this week.</p>
          ) : (
            <ul>
              {teamOnLeaveThisWeek.slice(0, 6).map(t => {
                const theme = getLeaveTheme(t.leaveTypeCode, t.leaveTypeName);
                const sameDay = t.startDate === t.endDate;
                return (
                  <li key={t.id} className="flex items-center gap-2.5 py-2 border-t border-slate-100 first:border-t-0">
                    <span className="inline-grid place-content-center w-8 h-8 rounded-full font-bold text-[11px] flex-shrink-0" style={avatarBgStyle(t.name)}>
                      {initialsOf(t.name)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-semibold text-slate-800 truncate">{t.name}</p>
                      <p className="text-[11.5px] text-slate-500">
                        {new Date(t.startDate).getDate()}{!sameDay ? `–${new Date(t.endDate).getDate()}` : ''} {new Date(t.endDate).toLocaleDateString('en-US', { month: 'short' })}
                      </p>
                    </div>
                    <span className="inline-flex items-center font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-md flex-shrink-0" style={{ color: theme.color, background: theme.soft }}>
                      {(t.leaveTypeCode || t.leaveTypeName).slice(0, 4).toUpperCase()}
                    </span>
                  </li>
                );
              })}
              {teamOnLeaveThisWeek.length > 6 && (
                <li className="text-[11px] text-slate-400 text-center py-2">+{teamOnLeaveThisWeek.length - 6} more</li>
              )}
            </ul>
          )}
        </div>
      </div>

      {/* Upcoming holidays */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100">
          <h3 className="text-base font-medium text-slate-900">Upcoming holidays</h3>
        </div>
        <div className="px-5 py-2">
          {upcomingHolidays.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">No upcoming holidays.</p>
          ) : (
            <ul>
              {upcomingHolidays.map(h => {
                const d = h.d;
                return (
                  <li key={h.id} className="flex items-center gap-3 py-2.5 border-t border-slate-100 first:border-t-0">
                    <span className="w-[42px] h-[44px] flex-none rounded-lg bg-emerald-50 text-emerald-700 flex flex-col items-center justify-center text-[10px] font-semibold leading-tight">
                      <span className="text-base font-extrabold">{d.getDate()}</span>
                      {d.toLocaleDateString('en-US', { month: 'short' })}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-slate-800 truncate">{h.name}</p>
                      <p className="text-[11.5px] text-slate-500">{['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][d.getDay()]}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-slate-500">{label}</span>
      <span className="text-xs font-semibold text-slate-900 text-right">{value}</span>
    </div>
  );
}

function formatCategory(employmentType: string) {
  return employmentType.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('-');
}

/* ════════════════════════════════════════════════════════════════════
   MANAGER VIEW — 4 KPIs + approve table + 30-day team calendar
   ════════════════════════════════════════════════════════════════════ */
function ManagerView({ loading, leaveRequests, leaveTypes, holidays, teamCalendar, onCancelled, onLeaveTodayCount, showTeamLeaves, setShowTeamLeaves }: {
  loading: boolean; leaveRequests: LeaveRequest[]; leaveTypes: LeaveType[]; holidays: Holiday[]; teamCalendar: { team: any[]; leaves: any[]; byDate: Record<string, number[]> } | null; onCancelled: () => void; onLeaveTodayCount: number;
  showTeamLeaves: boolean; setShowTeamLeaves: (v: boolean) => void;
}) {
  const pendingApprovals = leaveRequests.filter(r => r.status === 'pending');
  const onLeaveToday = leaveRequests.filter(r => r.status === 'approved' && new Date(r.startDate) <= new Date() && new Date(r.endDate) >= new Date());

  const now = new Date();
  const dow = now.getDay();
  const weekStart = new Date(now); weekStart.setDate(now.getDate() - ((dow + 6) % 7)); weekStart.setHours(0, 0, 0, 0);
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 6); weekEnd.setHours(23, 59, 59, 999);
  const outThisWeek = leaveRequests.filter(r => (r.status === 'approved' || r.status === 'pending') && new Date(r.startDate) <= weekEnd && new Date(r.endDate) >= weekStart);

  const lopDays = leaveRequests
    .filter(r => r.status === 'approved' && new Date(r.startDate).getMonth() === now.getMonth() && new Date(r.startDate).getFullYear() === now.getFullYear())
    .reduce((s, r) => {
      const code = (r.leaveType?.code || '').toLowerCase();
      if (!code.includes('lop') && !code.includes('unpaid')) return s;
      const hs = new Set(holidays.map(h => new Date(h.date).toISOString().split('T')[0]));
      return s + (r.halfDay ? 0.5 : getDaysBetween(r.startDate, r.endDate, hs));
    }, 0);

  const kpis = [
    { label: 'Pending approvals', value: pendingApprovals.length, tone: 'warn' as const, icon: <FiClock className="w-4 h-4" />, foot: `${pendingApprovals.filter(a => new Date(a.startDate) < new Date()).length} back-dated` },
    { label: 'On leave today', value: onLeaveTodayCount, tone: 'neutral' as const, icon: <FiCalendar className="w-4 h-4" />, foot: onLeaveToday[0] ? `${onLeaveToday[0].employee?.firstName || ''} ${onLeaveToday[0].employee?.lastName || ''}`.trim() : 'No one today' },
    { label: 'Out this week', value: outThisWeek.length, tone: 'neutral' as const, icon: <FiUsers className="w-4 h-4" />, foot: `${weekStart.getDate()}–${weekEnd.getDate()} ${now.toLocaleDateString('en-US', { month: 'short' })}` },
    { label: 'Team LOP · ' + now.toLocaleDateString('en-US', { month: 'short' }), value: fmtNum(lopDays), tone: lopDays > 0 ? 'err' as const : 'neutral' as const, icon: <FiAlertCircle className="w-4 h-4" />, foot: lopDays > 0 ? 'Feeds payroll' : 'None this month' },
  ];

  // Sub-tab state: Needs approval vs Holds & cancellations
  const [teamSubTab, setTeamSubTab] = useState<'approvals' | 'holds'>('approvals');
  const holdsCount = leaveRequests.filter(r => r.status === 'on_hold' || r.status === 'cancel_requested').length;

  return (
    <div className="space-y-4">
      {/* 4 KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {kpis.map(k => <KpiCard key={k.label} {...k} />)}
      </div>

      {/* Sub-tab navigation: Needs approval / Holds & cancellations */}
      <div className="border-b border-slate-200">
        <div className="flex gap-1">
          <button
            onClick={() => setTeamSubTab('approvals')}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${teamSubTab === 'approvals' ? 'border-blue-500 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
            <FiCheck className="w-4 h-4" /> Needs approval
            {pendingApprovals.length > 0 && <span className="ml-1 px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded-full text-[10px] font-bold">{pendingApprovals.length}</span>}
          </button>
          <button
            onClick={() => setTeamSubTab('holds')}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${teamSubTab === 'holds' ? 'border-blue-500 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
            <FiPauseCircle className="w-4 h-4" /> Holds &amp; cancellations
            {holdsCount > 0 && <span className="ml-1 px-1.5 py-0.5 bg-violet-100 text-violet-700 rounded-full text-[10px] font-bold">{holdsCount}</span>}
          </button>
        </div>
      </div>

      {teamSubTab === 'approvals' && (
        <ApproveLeavesTable pendingApprovals={pendingApprovals} holidays={holidays} onCancelled={onCancelled} />
      )}

      {teamSubTab === 'holds' && (
        <TeamActionsTable leaveRequests={leaveRequests} onCancelled={onCancelled} />
      )}

      {/* ─── Team Leaves button + collapsible table ─── */}
      <TeamLeavesSection
        leaveRequests={leaveRequests}
        leaveTypes={leaveTypes}
        showTable={showTeamLeaves}
        setShowTable={setShowTeamLeaves}
      />

      <TeamCalendarGrid teamCalendar={teamCalendar} holidays={holidays} leaveRequests={leaveRequests} />
    </div>
  );
}

/* ── KPI Card (portal style with colored left bar) ── */
function KpiCard({ label, value, unit, foot, tone = 'neutral', icon }: {
  label: string; value: number | string; unit?: string; foot?: string; tone?: 'neutral' | 'warn' | 'err' | 'ok'; icon: ReactNode;
}) {
  const barColor = tone === 'warn' ? 'bg-amber-500' : tone === 'err' ? 'bg-red-500' : tone === 'ok' ? 'bg-blue-500' : 'bg-transparent';
  const iconColor = tone === 'warn' ? 'text-amber-500' : tone === 'err' ? 'text-red-500' : tone === 'ok' ? 'text-emerald-500' : 'text-slate-400';
  return (
    <div className={`relative bg-white border border-slate-200 rounded-xl shadow-sm px-4 py-3.5 overflow-hidden`}>
      <div className={`absolute inset-y-0 left-0 w-[3px] ${barColor}`} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-500">{label}</span>
        <span className={iconColor}>{icon}</span>
      </div>
      <p className="text-[26px] font-extrabold tracking-tight text-slate-900 mt-1.5 leading-none">
        {value}{unit && <span className="text-[13px] font-semibold text-slate-400 ml-0.5">{unit}</span>}
      </p>
      {foot && <p className="text-xs text-slate-500 mt-1.5 truncate" title={foot}>{foot}</p>}
    </div>
  );
}

/* ── Approve Leaves Table (checkboxes + flags + approve/reject) ── */
function ApproveLeavesTable({ pendingApprovals, holidays, onCancelled }: {
  pendingApprovals: LeaveRequest[]; holidays: Holiday[]; onCancelled: () => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [typeF, setTypeF] = useState<string>('all');
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<LeaveRequest | null>(null);
  const [bulkApproving, setBulkApproving] = useState(false);
  // Per-day partial approval: when set, a modal opens showing each day in
  // the leave range with Approve/Reject toggles. The manager can approve
  // some days and reject others in a single action.
  const [perDayFor, setPerDayFor] = useState<LeaveRequest | null>(null);

  const filtered = typeF === 'all' ? pendingApprovals : pendingApprovals.filter(a => a.leaveTypeId === typeF);
  const allOn = filtered.length > 0 && filtered.every(a => selected.includes(a.id));
  const toggle = (id: string) => setSelected(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);

  const approveOne = async (id: string) => {
    try {
      setApprovingId(id);
      const res = await fetch(`/api/leave/${id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ status: 'approved', comments: 'Approved' }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { throw new Error(d.error || 'Failed to approve'); }
      // BUG_258 fix: read the server's response instead of hardcoding a false
      // "balance deducted" toast. One click now finalizes the leave when the
      // approver is authorized for every remaining tier (server-side loop);
      // when the chain moves to a DIFFERENT approver, the message says so.
      if (d.workflowFinalized || d.leaveRequest?.status === 'approved') {
        toast.success(d.message || 'Leave approved · balance deducted');
      } else if (d.workflowAdvanced) {
        toast.success(d.message || `Tier approved — awaiting tier ${d.nextTier} approver`);
      } else {
        toast.success(d.message || 'Leave approved');
      }
      onCancelled();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Failed to approve'); }
    finally { setApprovingId(null); }
  };

  const bulkApprove = async () => {
    if (selected.length === 0) return;
    try {
      setBulkApproving(true);
      let ok = 0, fail = 0;
      for (const id of selected) {
        const res = await fetch(`/api/leave/${id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ status: 'approved', comments: 'Bulk approved' }) });
        if (res.ok) ok++; else fail++;
      }
      if (ok > 0) toast.success(`${ok} request${ok === 1 ? '' : 's'} approved`);
      if (fail > 0) toast.error(`${fail} failed to approve`);
      setSelected([]);
      onCancelled();
    } finally { setBulkApproving(false); }
  };

  const confirmReject = async (reason: string) => {
    if (!rejecting) return;
    try {
      const res = await fetch(`/api/leave/${rejecting.id}`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ status: 'rejected', comments: reason }) });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Failed to reject'); }
      toast.success('Leave rejected · employee notified');
      setRejecting(null);
      onCancelled();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Failed to reject'); }
  };

  const th = 'px-3 py-2.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap';

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
        <div>
          <h3 className="text-base font-medium text-slate-900">Approve Hold &amp; Cancellation Requests</h3>
          <p className="text-xs text-slate-500 mt-0.5">Accept or reject leave requests · oldest first</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={typeF} onChange={e => setTypeF(e.target.value)} className="h-8 px-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 bg-white">
            <option value="all">All types</option>
            {/* Group by leave type id */}
            {Array.from(new Set(pendingApprovals.map(a => a.leaveTypeId))).map(id => {
              const lt = pendingApprovals.find(a => a.leaveTypeId === id)?.leaveType;
              return <option key={id} value={id}>{lt?.code || lt?.name || id}</option>;
            })}
          </select>
          <button
            onClick={bulkApprove}
            disabled={!selected.length || bulkApproving}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-50"
          >
            {bulkApproving ? <FiLoader className="w-3.5 h-3.5 animate-spin" /> : <FiCheck className="w-3.5 h-3.5" />}
            Approve selected{selected.length ? ` (${selected.length})` : ''}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[900px]">
          <thead className="border-b border-slate-100 bg-slate-50/40">
            <tr>
              <th className={`text-left ${th} w-9`}>
                <input type="checkbox" checked={allOn} onChange={() => setSelected(allOn ? [] : filtered.map(a => a.id))} className="w-3.5 h-3.5 accent-blue-600 cursor-pointer" />
              </th>
              <th className={`text-left ${th}`}>Employee</th>
              <th className={`text-left ${th}`}>Type</th>
              <th className={`text-left ${th}`}>Dates</th>
              <th className={`text-right ${th}`}>Days</th>
              <th className={`text-right ${th}`}>Balance</th>
              <th className={`text-left ${th}`}>Flags</th>
              <th className={`text-right ${th}`}>Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr><td colSpan={8} className="px-4 py-12 text-center">
                <FiCheck className="w-9 h-9 text-emerald-400 mx-auto mb-2" />
                <p className="text-slate-500 font-medium">All caught up — no pending requests.</p>
              </td></tr>
            ) : filtered.map(a => {
              const fullName = a.employee ? `${a.employee.firstName} ${a.employee.lastName}`.trim() : 'Unknown';
              const theme = getLeaveTheme(a.leaveType?.code, a.leaveType?.name);
              const hs = new Set(holidays.map(h => new Date(h.date).toISOString().split('T')[0]));
              const days = a.halfDay ? 0.5 : getDaysBetween(a.startDate, a.endDate, hs);
              const isBackDated = new Date(a.startDate) < new Date();
              const isSel = selected.includes(a.id);
              // We don't have leave balance per team-member here — show '—' unless available
              const balanceLabel: string | null = null;
              return (
                <tr key={a.id} className={`hover:bg-slate-50/60 ${isSel ? 'bg-blue-50/40' : ''}`}>
                  <td className="px-3 py-3">
                    <input type="checkbox" checked={isSel} onChange={() => toggle(a.id)} className="w-3.5 h-3.5 accent-blue-600 cursor-pointer" />
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-grid place-content-center w-7 h-7 rounded-full font-bold text-[11px] flex-shrink-0" style={avatarBgStyle(fullName)}>{initialsOf(fullName)}</span>
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-slate-800 truncate">{fullName}</p>
                        <p className="text-[11px] text-slate-500 truncate max-w-[200px]" title={a.reason || ''}>{a.reason || '—'}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span className="inline-flex items-center font-mono text-[11px] font-bold px-2 py-0.5 rounded-md" style={{ color: theme.color, background: theme.soft }} title={a.leaveType?.name}>
                      {(a.leaveType?.code || a.leaveType?.name || 'L').slice(0, 5).toUpperCase()}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-sm text-slate-700 whitespace-nowrap">
                    {fmtRange(a.startDate, a.endDate)}
                    <p className="text-[11px] text-slate-400 mt-0.5">{appliedShort(a.createdAt || undefined)}</p>
                  </td>
                  <td className="px-3 py-3 text-sm text-slate-700 text-right tabular-nums whitespace-nowrap">{fmtNum(days)}</td>
                  <td className="px-3 py-3 text-sm text-slate-500 text-right tabular-nums whitespace-nowrap">{balanceLabel !== null ? fmtNum(Number(balanceLabel)) : '—'}</td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1 max-w-[200px]">
                      {isBackDated && <span className="inline-flex items-center text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">Back-dated</span>}
                      {a.appliedByHR && <span className="inline-flex items-center text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200">HR</span>}
                      {!isBackDated && !a.appliedByHR && <span className="text-[11px] text-slate-400">—</span>}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex gap-1.5 items-center">
                      <button onClick={() => approveOne(a.id)} disabled={approvingId === a.id}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50">
                        {approvingId === a.id ? <FiLoader className="w-3.5 h-3.5 animate-spin" /> : <FiCheck className="w-3.5 h-3.5" />}
                        Approve
                      </button>
                      {/* Per-day partial approval: only show for multi-day leaves.
                          Opens a modal where the manager can approve some days
                          and reject others in a single action. */}
                      {days > 1 && (
                        <button onClick={() => setPerDayFor(a)} title="Approve per-day (accept some, reject others)"
                          className="h-7 px-2 rounded-lg border border-violet-200 bg-violet-50 inline-flex items-center justify-center gap-1 text-violet-700 hover:bg-violet-100 text-[10px] font-bold whitespace-nowrap">
                          <FiCalendar className="w-3 h-3" /> Per-day
                        </button>
                      )}
                      <button onClick={() => setRejecting(a)} title="Reject"
                        className="w-7 h-7 rounded-lg border border-slate-200 bg-white inline-flex items-center justify-center text-slate-500 hover:bg-red-50 hover:border-red-200 hover:text-red-600">
                        <FiX className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Reject modal */}
      {rejecting && <RejectModal req={rejecting} onClose={() => setRejecting(null)} onConfirm={confirmReject} />}
      {/* Per-day partial approval modal */}
      {perDayFor && <PerDayApproveModal req={perDayFor} onClose={() => setPerDayFor(null)} onCancelled={onCancelled} />}
    </div>
  );
}

/* ── Reject Modal ── */
function RejectModal({ req, onClose, onConfirm }: { req: LeaveRequest; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState(false);
  const fullName = req.employee ? `${req.employee.firstName} ${req.employee.lastName}`.trim() : 'Unknown';
  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-5" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl p-5 w-full max-w-md">
        <h3 className="text-base font-medium text-slate-900">Reject leave request</h3>
        <p className="text-xs text-slate-500 mt-1">{fullName} · {req.leaveType?.name || 'Leave'} · {fmtRange(req.startDate, req.endDate)}</p>
        <label className="block text-xs font-semibold text-slate-700 mt-4 mb-1.5">Rejection reason <span className="text-red-500">*</span></label>
        <textarea
          rows={3}
          autoFocus
          value={reason}
          onChange={e => { setReason(e.target.value); setErr(false); }}
          placeholder="Shared with the employee in the notification"
          className={`w-full px-3 py-2.5 rounded-lg border text-sm resize-none focus:outline-none focus:ring-2 ${err ? 'border-red-300 focus:ring-red-500/20' : 'border-slate-200 focus:ring-blue-500/20 focus:border-blue-400'}`}
        />
        {err && <p className="text-xs text-red-600 mt-1.5 font-semibold">Reason is mandatory on reject.</p>}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="h-9 px-4 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={() => reason.trim() ? onConfirm(reason.trim()) : setErr(true)} className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold inline-flex items-center gap-1.5">
            <FiX className="w-4 h-4" /> Reject
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Per-day Partial Approval Modal ── */
// Lets the manager approve some days and reject others in a single action.
// Each day in the leave range gets an Approve/Reject toggle. On confirm,
// the PATCH /api/leave/[id] endpoint receives { status: 'approved',
// dayStatuses: [...] } and persists the per-day breakdown. The leave is
// marked 'partially_approved' when any day is rejected; only approved days
// are deducted from the balance.
function PerDayApproveModal({ req, onClose, onCancelled }: { req: LeaveRequest; onClose: () => void; onCancelled: () => void }) {
  const [decisions, setDecisions] = useState<Record<string, 'approved' | 'rejected'>>(() => {
    const init: Record<string, 'approved' | 'rejected'> = {};
    const s = new Date(req.startDate);
    const e = new Date(req.endDate);
    const c = new Date(s);
    let g = 0;
    while (c <= e && g < 400) { g++; init[c.toISOString().split('T')[0]] = 'approved'; c.setDate(c.getDate() + 1); }
    return init;
  });
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const dates = Object.keys(decisions).sort();
  const approvedCount = Object.values(decisions).filter(v => v === 'approved').length;
  const rejectedCount = dates.length - approvedCount;
  const fullName = req.employee ? `${req.employee.firstName} ${req.employee.lastName}`.trim() : 'Unknown';

  const toggle = (date: string) => setDecisions(prev => ({ ...prev, [date]: prev[date] === 'approved' ? 'rejected' : 'approved' }));
  const setAll = (d: 'approved' | 'rejected') => setDecisions(prev => { const n: Record<string, 'approved' | 'rejected'> = {}; for (const k of Object.keys(prev)) n[k] = d; return n; });

  const submit = async () => {
    try {
      setBusy(true);
      const dayStatuses = Object.entries(decisions).map(([date, decision]) => ({ date, decision }));
      const res = await fetch(`/api/leave/${req.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: 'approved', comments: comment, dayStatuses }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to submit');
      toast.success(d.message || `Approved ${approvedCount} of ${dates.length} day(s)`);
      onClose();
      onCancelled();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-5" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl p-5 w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <h3 className="text-base font-medium text-slate-900">Approve per-day</h3>
        <p className="text-xs text-slate-500 mt-1">{fullName} · {req.leaveType?.name || 'Leave'} · {fmtRange(req.startDate, req.endDate)}</p>
        <p className="text-[11px] text-slate-500 mt-1.5">Approve some days and reject others. The employee will see exactly which days were accepted.</p>

        {/* Bulk actions */}
        <div className="flex items-center gap-2 mt-4 mb-2">
          <button onClick={() => setAll('approved')} className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-700 hover:bg-emerald-200">Approve all</button>
          <button onClick={() => setAll('rejected')} className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-red-100 text-red-700 hover:bg-red-200">Reject all</button>
          <span className="ml-auto text-[11px] font-semibold text-slate-600">{approvedCount} approved · {rejectedCount} rejected</span>
        </div>

        {/* Per-day list */}
        <div className="space-y-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 p-2">
          {dates.map(dateStr => {
            const d = new Date(dateStr + 'T00:00:00Z');
            const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
            const isApproved = decisions[dateStr] === 'approved';
            const dow = d.getUTCDay();
            const isWeekend = dow === 0 || dow === 6;
            return (
              <div key={dateStr} className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-slate-50">
                <span className={`text-xs font-medium flex-1 ${isWeekend ? 'text-slate-400' : 'text-slate-700'}`}>
                  {dayLabel}{isWeekend ? ' (weekend)' : ''}
                </span>
                <button onClick={() => toggle(dateStr)} type="button"
                  className={`text-[10px] font-bold px-2.5 py-1 rounded transition-colors ${isApproved ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-500 hover:bg-slate-300'}`}>
                  ✓ Approve
                </button>
                <button onClick={() => toggle(dateStr)} type="button"
                  className={`text-[10px] font-bold px-2.5 py-1 rounded transition-colors ${!isApproved ? 'bg-red-500 text-white' : 'bg-slate-200 text-slate-500 hover:bg-slate-300'}`}>
                  ✗ Reject
                </button>
              </div>
            );
          })}
        </div>

        {rejectedCount > 0 && (
          <p className="text-[11px] text-violet-700 mt-2 font-medium">
            This leave will be marked as <strong>Partially Approved</strong> — only {approvedCount} of {dates.length} day(s) will be deducted from the balance.
          </p>
        )}

        {/* Comment */}
        <label className="block text-xs font-semibold text-slate-700 mt-4 mb-1.5">Comment (optional — visible to employee)</label>
        <textarea rows={2} value={comment} onChange={e => setComment(e.target.value)}
          placeholder="e.g. Approved Mon–Tue, rejected Wed–Fri due to project deadline"
          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" />

        {/* Actions */}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="h-9 px-4 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={submit} disabled={busy}
            className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50">
            {busy ? <FiLoader className="w-4 h-4 animate-spin" /> : <FiCheck className="w-4 h-4" />}
            {busy ? 'Processing…' : `Confirm — ${approvedCount}/${dates.length} days approved`}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Team Calendar (30-day grid, one row per team member) ── */
function TeamCalendarGrid({ teamCalendar, holidays, leaveRequests }: {
  teamCalendar: { team: any[]; leaves: any[]; byDate: Record<string, number[]> } | null;
  holidays: Holiday[];
  leaveRequests: LeaveRequest[];
}) {
  const now = new Date();
  const [calDate, setCalDate] = useState<{ year: number; month: number }>({ year: now.getFullYear(), month: now.getMonth() });
  const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const DOW_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  // Compute number of days in the selected month
  const daysInMonth = new Date(calDate.year, calDate.month + 1, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const holidaySet = useMemo(() => new Set(holidays.map(h => new Date(h.date).toISOString().split('T')[0])), [holidays]);

  const team = teamCalendar?.team || [];
  const leaves = teamCalendar?.leaves || [];

  const todayStr = new Date().toISOString().split('T')[0];
  const todayDay = now.getDate();
  const isThisMonth = calDate.year === now.getFullYear() && calDate.month === now.getMonth();

  const prevMonth = () => setCalDate(p => { const d = new Date(p.year, p.month - 1, 1); return { year: d.getFullYear(), month: d.getMonth() }; });
  const nextMonth = () => setCalDate(p => { const d = new Date(p.year, p.month + 1, 1); return { year: d.getFullYear(), month: d.getMonth() }; });

  const dowOf = (day: number) => new Date(calDate.year, calDate.month, day).getDay();
  const dateStrOf = (day: number) => `${calDate.year}-${String(calDate.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const leaveByEmpAndDay = useMemo(() => {
    const map = new Map<string, { leave: any; }>();
    for (const lv of leaves) {
      const s = new Date(lv.startDate); const e = new Date(lv.endDate);
      const c = new Date(s); let g = 0;
      while (c <= e && g < 400) {
        g++;
        const dk = c.toISOString().split('T')[0];
        if (dk.startsWith(`${calDate.year}-${String(calDate.month + 1).padStart(2, '0')}-`)) {
          map.set(`${lv.employee?.id}|${dk}`, { leave: lv });
        }
        c.setDate(c.getDate() + 1);
      }
    }
    return map;
  }, [leaves, calDate]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 flex items-center justify-between border-b border-slate-100 flex-wrap gap-2">
        <div>
          <h3 className="text-base font-medium text-slate-900">Team calendar</h3>
          <p className="text-xs text-slate-500 mt-0.5">{MONTH_NAMES[calDate.month]} {calDate.year} · {team.length} members</p>
        </div>
        <div className="inline-flex items-center gap-2">
          <button onClick={prevMonth} className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 inline-flex items-center justify-center"><FiChevronLeft className="w-4 h-4" /></button>
          <span className="text-sm font-bold text-slate-700 min-w-[90px] text-center">{MONTH_NAMES[calDate.month].slice(0, 3)} {calDate.year}</span>
          <button onClick={nextMonth} className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 inline-flex items-center justify-center"><FiChevronRight className="w-4 h-4" /></button>
        </div>
      </div>
      <div className="p-4 overflow-x-auto">
        <div className="min-w-[900px]">
          {/* Header row: day numbers */}
          <div className="grid gap-0.5 mb-1.5" style={{ gridTemplateColumns: `170px repeat(${daysInMonth}, minmax(26px, 1fr))` }}>
            <div />
            {days.map(d => {
              const dow = dowOf(d);
              const isWeekend = dow === 0 || dow === 6;
              const isHoliday = holidaySet.has(dateStrOf(d));
              const isToday = isThisMonth && d === todayDay;
              return (
                <div key={d} className={`text-center text-[10.5px] font-semibold py-1 rounded-md ${isToday ? 'bg-emerald-50 text-emerald-700' : isHoliday ? 'text-amber-600' : isWeekend ? 'text-slate-300' : 'text-slate-500'}`}>
                  <span className="block text-[8.5px] font-bold opacity-70">{DOW_LETTERS[dow]}</span>
                  {d}
                </div>
              );
            })}
          </div>
          {/* Member rows */}
          {team.length === 0 ? (
            <p className="text-center text-xs text-slate-400 py-8">No team members found.</p>
          ) : team.map(m => {
            const name = `${m.firstName || ''} ${m.lastName || ''}`.trim() || 'Unknown';
            return (
              <div key={m.id} className="grid gap-0.5 mb-0.5 items-center" style={{ gridTemplateColumns: `170px repeat(${daysInMonth}, minmax(26px, 1fr))` }}>
                <div className="flex items-center gap-2 text-[12.5px] font-semibold text-slate-700 pr-2 truncate">
                  <span className="inline-grid place-content-center w-6 h-6 rounded-full font-bold text-[10px] flex-shrink-0" style={avatarBgStyle(name)}>{initialsOf(name)}</span>
                  <span className="truncate">{name}</span>
                </div>
                {days.map(d => {
                  const dow = dowOf(d);
                  const isWeekend = dow === 0 || dow === 6;
                  const isHoliday = holidaySet.has(dateStrOf(d));
                  const dk = dateStrOf(d);
                  const lv = leaveByEmpAndDay.get(`${m.id}|${dk}`)?.leave;
                  const isToday = isThisMonth && d === todayDay;
                  const theme = lv ? getLeaveTheme(lv.leaveType?.code, lv.leaveType?.name) : null;
                  const isPending = lv?.status === 'pending';
                  // Determine if this day is the start of the leave bar
                  const leaveStart = lv ? new Date(lv.startDate) : null;
                  const leaveEnd = lv ? new Date(lv.endDate) : null;
                  const dayDate = new Date(`${dk}T00:00:00`);
                  const isStart = leaveStart && dayDate.getTime() === leaveStart.getTime();
                  const isEnd = leaveEnd && dayDate.getTime() === leaveEnd.getTime();
                  return (
                    <div key={d} className={`h-[26px] rounded-md relative ${isWeekend ? 'bg-slate-100' : 'bg-slate-50/50'} ${isToday ? 'ring-1 ring-emerald-400/30' : ''}`}>
                      {lv && theme && (
                        <span
                          className={`absolute inset-y-1 ${isStart ? 'left-1' : '-left-0.5'} ${isEnd ? 'right-1' : '-right-0.5'} flex items-center justify-center text-[9px] font-extrabold rounded-[5px] border ${isPending ? 'border-dashed' : ''}`}
                          style={{ background: isPending ? `repeating-linear-gradient(-45deg, ${theme.soft} 0 5px, #fff 5px 10px)` : theme.soft, color: theme.color, borderColor: theme.color + '40' }}
                          title={`${name} · ${lv.leaveType?.name || 'Leave'} · ${lv.status}`}
                        >
                          {isStart ? (lv.leaveType?.code || 'L').slice(0, 3).toUpperCase() : ''}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {/* Legend */}
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-slate-500">
            <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-2.5 rounded bg-emerald-100 border border-blue-500" />Approved</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-2.5 rounded border border-dashed border-blue-500" style={{ background: 'repeating-linear-gradient(-45deg, #ecfdf5 0 4px, #fff 4px 8px)' }} />Pending</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-2.5 rounded bg-slate-100 border border-slate-200" />Weekly off / holiday</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   HR VIEW — 4 KPIs + quick actions + dept overview + leave-by-type + setup + jobs + activity
   ════════════════════════════════════════════════════════════════════ */
function HRView({ loading, leaveRequests, leaveTypes, onLeaveTodayCount }: { loading: boolean; leaveRequests: LeaveRequest[]; leaveTypes: LeaveType[]; onLeaveTodayCount: number }) {
  const router = useRouter();
  const now = new Date();
  const pending = leaveRequests.filter(r => r.status === 'pending');
  const approved = leaveRequests.filter(r => r.status === 'approved');
  const lopDays = approved
    .filter(r => { const c = (r.leaveType?.code || '').toLowerCase(); return c.includes('lop') || c.includes('unpaid'); })
    .reduce((s, r) => s + (r.halfDay ? 0.5 : 1), 0);

  const teamSize = new Set(leaveRequests.map(r => r.employeeId)).size || 1;

  // Department aggregation from leaveRequests
  const depts = useMemo(() => {
    const map = new Map<string, { name: string; head: number; onLeave: number; pending: number; lop: number }>();
    for (const r of leaveRequests) {
      const dn = r.employee?.department?.name || 'Unassigned';
      if (!map.has(dn)) map.set(dn, { name: dn, head: 0, onLeave: 0, pending: 0, lop: 0 });
      const d = map.get(dn)!;
      d.head += 1; // headcount from unique employees in this dept
      if (r.status === 'approved' && new Date(r.startDate) <= now && new Date(r.endDate) >= now) d.onLeave += 1;
      if (r.status === 'pending') d.pending += 1;
      const code = (r.leaveType?.code || '').toLowerCase();
      if (r.status === 'approved' && (code.includes('lop') || code.includes('unpaid'))) d.lop += (r.halfDay ? 0.5 : 1);
    }
    // headcount should be unique employees not request count
    const uniqueByDept = new Map<string, Set<string>>();
    for (const r of leaveRequests) {
      const dn = r.employee?.department?.name || 'Unassigned';
      if (!uniqueByDept.has(dn)) uniqueByDept.set(dn, new Set());
      uniqueByDept.get(dn)!.add(r.employeeId);
    }
    const arr = Array.from(map.values());
    for (const d of arr) {
      d.head = uniqueByDept.get(d.name)?.size || d.head;
    }
    return arr.sort((a, b) => b.head - a.head).slice(0, 8);
  }, [leaveRequests]);

  const totalHead = depts.reduce((s, d) => s + d.head, 0) || teamSize;

  const kpis = [
    { label: 'On leave today', value: onLeaveTodayCount, unit: ` / ${totalHead}`, tone: 'neutral' as const, icon: <FiCalendar className="w-4 h-4" />, foot: totalHead > 0 ? `${((onLeaveTodayCount / totalHead) * 100).toFixed(1)}% of workforce` : 'No data' },
    { label: 'Pending approvals', value: pending.length, tone: 'warn' as const, icon: <FiClock className="w-4 h-4" />, foot: `${pending.filter(p => new Date(p.startDate) < now).length} back-dated` },
    { label: 'LOP days · ' + now.toLocaleDateString('en-US', { month: 'short' }), value: fmtNum(lopDays), tone: lopDays > 0 ? 'err' as const : 'neutral' as const, icon: <FiAlertCircle className="w-4 h-4" />, foot: 'Feeds payroll cut-off' },
    { label: 'Profiles not linked', value: 0, tone: 'neutral' as const, icon: <FiUsers className="w-4 h-4" />, foot: 'New joiners · no policy' },
  ];

  // Leave taken by type bar chart
  const byType = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of leaveRequests) {
      if (r.status !== 'approved') continue;
      const key = r.leaveType?.code || r.leaveType?.name || 'Other';
      map.set(key, (map.get(key) || 0) + (r.halfDay ? 0.5 : 1));
    }
    // Also include leave types that have 0 days
    for (const lt of leaveTypes) {
      const key = lt.code;
      if (!map.has(key)) map.set(key, 0);
    }
    return Array.from(map.entries()).map(([code, days]) => {
      const lt = leaveTypes.find(l => l.code === code);
      return { code, name: lt?.name || code, days, theme: getLeaveTheme(code, lt?.name) };
    }).sort((a, b) => b.days - a.days);
  }, [leaveRequests, leaveTypes]);
  const maxType = Math.max(1, ...byType.map(b => b.days));

  // Recent activity feed (from leaveRequests status changes)
  const activity = useMemo(() => leaveRequests
    .slice()
    .sort((a, b) => new Date(b.createdAt || b.startDate).getTime() - new Date(a.createdAt || a.startDate).getTime())
    .slice(0, 6)
    .map(r => {
      const who = r.employee ? `${r.employee.firstName} ${r.employee.lastName}`.trim() : 'Unknown';
      const status = (r.status || '').toLowerCase();
      const kindMap: Record<string, 'Approved' | 'Rejected' | 'Pending' | 'Cancelled'> = {
        approved: 'Approved', rejected: 'Rejected', pending: 'Pending', cancelled: 'Cancelled',
      };
      const kind = kindMap[status] || 'Pending';
      const verb = status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : status === 'cancelled' ? 'cancelled' : 'submitted';
      const when = r.createdAt ? timeAgo(new Date(r.createdAt)) : '—';
      return {
        who,
        what: `${verb} ${r.leaveType?.code || 'leave'} · ${fmtRange(r.startDate, r.endDate)}`,
        when,
        kind,
      };
    }), [leaveRequests]);

  // ─── Fetch actual backend configuration status for the checklist ───
  // The checklist status is now based on real data, not hardcoded values.
  // Bug 3 fix: employeesWithPolicy counts employees whose leavePolicyId is
  // set on the Employee record (covers BOTH Bulk Policy Mapping writes and
  // individual profile assignments), merged with the leave-balance-derived
  // count so newly-mapped employees without balance records yet still count.
  const [configStatus, setConfigStatus] = useState<{
    policiesCount: number;
    rulesCount: number;
    mappingsCount: number;
    employeesWithPolicy: number;
    balanceRecords: number;
    leaveRequestsCount: number;
  }>({ policiesCount: 0, rulesCount: 0, mappingsCount: 0, employeesWithPolicy: 0, balanceRecords: 0, leaveRequestsCount: 0 });

  useEffect(() => {
    let cancelled = false;
    const fetchConfigStatus = async () => {
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
        const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
        const sq = scopeQuery();
        const sep = sq ? `&${sq}` : '';
        const [polRes, ruleRes, mapRes, balRes, lrRes, empRes] = await Promise.all([
          fetch('/api/policies?category=leave&limit=100', { headers }).catch(() => null),
          fetch('/api/leave-policy-rules?limit=100', { headers }).catch(() => null),
          fetch('/api/leave-type-policy-mappings?includeInactive=1', { headers }).catch(() => null),
          fetch('/api/leave/balance?limit=200', { headers }).catch(() => null),
          fetch('/api/leave?limit=100', { headers }).catch(() => null),
          // Bug 3 fix: fetch the company roster so we can count employees with
          // leavePolicyId actually set on their Employee record (covers BOTH
          // bulk policy mapping writes AND individual profile assignments),
          // not just employees who already have balance rows.
          fetch(`/api/employees?limit=500&excludeManagement=0${sep}`, { headers }).catch(() => null),
        ]);
        const polData = polRes?.ok ? await polRes.json() : {};
        const ruleData = ruleRes?.ok ? await ruleRes.json() : {};
        const mapData = mapRes?.ok ? await mapRes.json() : {};
        const balData = balRes?.ok ? await balRes.json() : {};
        const lrData = lrRes?.ok ? await lrRes.json() : {};
        const empData = empRes?.ok ? await empRes.json() : {};
        if (cancelled) return;
        // Bug 3 fix: employeesWithPolicy = union of (a) employees with a
        // leave balance row that has total > 0, AND (b) employees whose
        // Employee.leavePolicyId is set. This way the count updates
        // immediately after a Bulk Policy Mapping (which sets leavePolicyId),
        // even before monthly balance crediting runs.
        const balanceEmpIds = new Set(
          (balData.balances || []).filter((b: any) => b.total > 0).map((b: any) => b.employeeId || b.employee?.id).filter(Boolean),
        );
        const rosterEmps: any[] = empData.employees || empData.data || [];
        const rosterWithPolicy = rosterEmps.filter((e: any) => {
          if (e.leavePolicyId) return true;
          if (Array.isArray(e.leavePolicyIds) && e.leavePolicyIds.length > 0) return true;
          if (typeof e.leavePolicyIds === 'string') {
            try {
              const arr = JSON.parse(e.leavePolicyIds);
              if (Array.isArray(arr) && arr.length > 0) return true;
            } catch { /* ignore */ }
          }
          return false;
        });
        const rosterEmpIds = new Set(rosterWithPolicy.map((e: any) => e.id));
        // Union: employees who appear in EITHER set are considered "assigned".
        const employeesWithPolicyCount = new Set([...balanceEmpIds, ...rosterEmpIds]).size;
        setConfigStatus({
          policiesCount: (polData.data || polData.policies || []).filter((p: any) => p.status === 'active').length,
          rulesCount: (ruleData.data || []).filter((r: any) => r.status === 'active').length,
          mappingsCount: (mapData.data || []).filter((m: any) => m.status === 'active').length,
          employeesWithPolicy: employeesWithPolicyCount,
          balanceRecords: (balData.balances || []).length,
          leaveRequestsCount: (lrData.leaveRequests || []).length,
        });
      } catch { /* non-fatal */ }
    };
    fetchConfigStatus();
    // Bug 3 fix: re-fetch when the page regains focus — covers the case where
    // the admin just completed a Bulk Policy Mapping in another tab and came
    // back here. The count should update immediately without a manual refresh.
    const onFocus = () => fetchConfigStatus();
    window.addEventListener('focus', onFocus);
    return () => { cancelled = true; window.removeEventListener('focus', onFocus); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Module Set-up checklist (corrected sequence) ───
  // Status is computed from actual backend configuration data.
  const setupItems = [
    {
      step: '1. Leave Types Creation',
      detail: `${leaveTypes.length} leave type(s) configured`,
      state: leaveTypes.length > 0 ? 'done' as const : 'todo' as const,
      screen: '/leave/setup',
    },
    {
      step: '2. Leave Policy Creation',
      detail: `${configStatus.policiesCount} active leave polic${configStatus.policiesCount === 1 ? 'y' : 'ies'}`,
      state: configStatus.policiesCount > 0 ? 'done' as const : 'todo' as const,
      screen: '/leave/setup',
    },
    {
      step: '3. Leave Rules Configuration',
      detail: `${configStatus.rulesCount} active rule(s) · ${configStatus.mappingsCount} type-policy mapping(s)`,
      state: configStatus.rulesCount > 0 ? 'done' as const : configStatus.policiesCount > 0 ? 'warn' as const : 'todo' as const,
      screen: '/leave/setup',
    },
    {
      step: '4. Employee Policy Assignment',
      detail: `${configStatus.employeesWithPolicy} employee(s) with assigned policy · via Bulk Policy Mapping or individual profile`,
      state: configStatus.employeesWithPolicy > 0 ? 'done' as const : configStatus.rulesCount > 0 ? 'warn' as const : 'todo' as const,
      screen: '/leave/bulk-policy-mapping',
    },
    // Bug 2 fix: "Upload Opening Balance" step REMOVED — the page it
    // navigates to (/leave/adjustments) no longer exists in the current UI.
    // Bug 3/4 fix: "Verify Sample Employee" renumbered to step 5, shows the
    // REAL leave request count, and navigates to /leave?view=self.
    {
      step: '5. Verify Sample Employee',
      detail: `${configStatus.leaveRequestsCount} leave request(s) on record — test end-to-end flow`,
      state: configStatus.leaveRequestsCount > 0 ? 'done' as const : configStatus.employeesWithPolicy > 0 ? 'warn' as const : 'todo' as const,
      screen: '/leave?view=self',
    },
  ];

  return (
    <div className="space-y-4">
      {/* 4 KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {kpis.map(k => <KpiCard key={k.label} {...k} />)}
      </div>

      {/* Two-column: left = dept overview + leave-by-type; right = setup + jobs + activity */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] gap-4 items-start">
        {/* Left column */}
        <div className="flex flex-col gap-4 min-w-0">
          {/* Department overview */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 flex items-center justify-between border-b border-slate-100 flex-wrap gap-2">
              <div>
                <h3 className="text-base font-medium text-slate-900">Department overview</h3>
                <p className="text-xs text-slate-500 mt-0.5">Today · {now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
              </div>
              <button onClick={() => router.push('/leave/reports/balance')} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <FiDownload className="w-3.5 h-3.5" /> Export
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[640px]">
                <thead className="border-b border-slate-100 bg-slate-50/40">
                  <tr>
                    <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Department</th>
                    <th className="px-3 py-2.5 text-right text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Headcount</th>
                    <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 uppercase tracking-wider">On leave today</th>
                    <th className="px-3 py-2.5 text-right text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Pending</th>
                    <th className="px-3 py-2.5 text-right text-[11px] font-semibold text-slate-500 uppercase tracking-wider">LOP (d)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {depts.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400 text-sm">No department data available.</td></tr>
                  ) : depts.map(d => (
                    <tr key={d.name} className="hover:bg-slate-50/60">
                      <td className="px-3 py-3 font-semibold text-slate-800">{d.name}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-700">{d.head}</td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-[90px] h-1.5 rounded-full bg-slate-100 overflow-hidden flex-none">
                            <div className="h-full bg-blue-500 rounded-full" style={{ width: `${Math.min(100, d.head > 0 ? (d.onLeave / d.head) * 100 * 8 : 0)}%` }} />
                          </div>
                          <span className="tabular-nums text-slate-700 text-sm">{d.onLeave}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-700">{d.pending || <span className="text-slate-400">0</span>}</td>
                      <td className={`px-3 py-3 text-right tabular-nums ${d.lop > 0 ? 'text-amber-700 font-bold' : 'text-slate-700'}`}>{fmtNum(d.lop)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Leave taken by type — horizontal bar chart */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100">
              <h3 className="text-base font-medium text-slate-900">Leave taken by type</h3>
              <p className="text-xs text-slate-500 mt-0.5">Days · FY {now.getFullYear()} to date</p>
            </div>
            <div className="p-5 space-y-3">
              {byType.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">No leave taken yet this year.</p>
              ) : byType.map(b => (
                <div key={b.code} className="grid items-center gap-3" style={{ gridTemplateColumns: 'minmax(120px, 150px) 1fr 52px' }}>
                  <div className="flex items-center gap-2 text-[12.5px] font-semibold text-slate-700 truncate">
                    <span className="inline-flex items-center font-mono text-[10px] font-bold px-1.5 py-0.5 rounded flex-shrink-0" style={{ color: b.theme.color, background: b.theme.soft }}>{b.code.slice(0, 4).toUpperCase()}</span>
                    <span className="truncate" title={b.name}>{b.name}</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full rounded-full transition-all duration-500" style={{ width: `${(b.days / maxType) * 100}%`, background: b.theme.color }} />
                  </div>
                  <span className="text-right text-[12.5px] font-bold text-slate-800 tabular-nums">{fmtNum(b.days)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right column */}
        <div className="flex flex-col gap-4">
          {/* Module set-up checklist — corrected sequence, no Scheduled Jobs */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100">
              <h3 className="text-base font-medium text-slate-900">Module set-up</h3>
              <p className="text-xs text-slate-500 mt-0.5">One-time configuration, in this order</p>
            </div>
            <div className="px-5 py-2">
              <ol>
                {setupItems.map((s, i) => {
                  const toneClasses = s.state === 'done'
                    ? { bg: 'bg-emerald-50 text-emerald-700', icon: <FiCheck className="w-3 h-3" /> }
                    : s.state === 'warn'
                      ? { bg: 'bg-amber-50 text-amber-700', icon: <span className="text-[10px] font-extrabold">!</span> }
                      : { bg: 'bg-slate-100 text-slate-400', icon: <span className="text-[10px] font-extrabold">{i + 1}</span> };
                  return (
                    <li key={s.step}>
                      <button
                        onClick={() => s.screen && router.push(s.screen)}
                        className="w-full flex items-start gap-3 py-2.5 border-t border-slate-100 first:border-t-0 hover:bg-slate-50/60 transition-colors text-left"
                      >
                        <span className={`w-6 h-6 flex-none rounded-full inline-grid place-content-center ${toneClasses.bg}`}>{toneClasses.icon}</span>
                        <div className="flex-1 min-w-0">
                          <p className="text-[13px] font-semibold text-slate-800">{s.step}</p>
                          <p className="text-[11.5px] text-slate-500">{s.detail}</p>
                        </div>
                        <FiChevronRight className="w-4 h-4 text-slate-300 flex-none mt-1" />
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>

          {/* Recent activity */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100">
              <h3 className="text-base font-medium text-slate-900">Recent activity</h3>
            </div>
            <div className="px-5 py-2">
              {activity.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">No recent activity.</p>
              ) : (
                <ul>
                  {activity.map((a, i) => {
                    const dotColor = a.kind === 'Approved' ? 'bg-blue-500' : a.kind === 'Rejected' ? 'bg-red-500' : a.kind === 'Cancelled' ? 'bg-slate-400' : 'bg-amber-500';
                    return (
                      <li key={i} className="flex gap-2.5 py-2.5 border-t border-slate-100 first:border-t-0">
                        <span className={`w-2 h-2 rounded-full mt-1.5 flex-none ${dotColor}`} />
                        <div className="min-w-0">
                          <p className="text-[12.5px] text-slate-700"><span className="font-semibold">{a.who}</span> {a.what}</p>
                          <p className="text-[11px] text-slate-400 mt-0.5">{a.when}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── time-ago helper ── */
function timeAgo(date: Date) {
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/* ── Team Leaves Section — button to toggle the table ── */
function TeamLeavesSection({ leaveRequests, leaveTypes, showTable, setShowTable }: {
  leaveRequests: any[]; leaveTypes: LeaveType[]; showTable: boolean; setShowTable: (v: boolean) => void;
}) {
  // Smooth-scroll to this section's own header whenever the table is expanded
  // from the inline toggle (keeps the experience consistent with the header
  // "Team Leave" button which also triggers a smooth scroll).
  const toggle = () => {
    const next = !showTable;
    setShowTable(next);
    if (next) {
      requestAnimationFrame(() => {
        setTimeout(() => {
          document.getElementById('team-leaves-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 50);
      });
    }
  };

  return (
    <div id="team-leaves-section" className="scroll-mt-24">
      {/* Toggle button */}
      <button
        onClick={toggle}
        className={`w-full h-10 px-4 rounded-xl border-2 border-dashed text-sm font-bold flex items-center justify-center gap-2 transition-colors ${showTable ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-500 hover:border-blue-300 hover:text-emerald-600'}`}
      >
        <FiUsers className="w-4 h-4" />
        {showTable ? 'Hide Team Leaves' : 'Team Leaves'}
        <span className="ml-1 px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded-full text-[10px] font-bold">{leaveRequests.length}</span>
      </button>

      {/* Collapsible table */}
      {showTable && (
        <div className="mt-3">
          <TeamLeavesTable leaveRequests={leaveRequests} leaveTypes={leaveTypes} />
        </div>
      )}
    </div>
  );
}

/* ── Team Leaves Table — all team leave requests with filters + status tabs ── */
function TeamLeavesTable({ leaveRequests, leaveTypes }: { leaveRequests: any[]; leaveTypes: LeaveType[] }) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'pending' | 'rejected' | 'cancelled'>('all');
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  const counts = {
    all: leaveRequests.length,
    approved: leaveRequests.filter(l => l.status === 'approved').length,
    pending: leaveRequests.filter(l => l.status === 'pending').length,
    rejected: leaveRequests.filter(l => l.status === 'rejected').length,
    cancelled: leaveRequests.filter(l => l.status === 'cancelled' || l.status === 'withdrawn').length,
  };

  // Sort newest first by createdAt
  const sorted = [...leaveRequests].sort((a, b) => {
    const da = new Date(a.createdAt || a.startDate || 0).getTime();
    const db = new Date(b.createdAt || b.startDate || 0).getTime();
    return db - da;
  });

  const filtered = sorted.filter(l => {
    if (statusFilter === 'all') {} else if (statusFilter === 'cancelled') { if (l.status !== 'cancelled' && l.status !== 'withdrawn') return false; }
    else if (l.status !== statusFilter) return false;
    if (typeFilter && l.leaveTypeId !== typeFilter) return false;
    if (search) {
      const name = `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.toLowerCase();
      const empId = (l.employee?.employeeId || '').toLowerCase();
      const reason = (l.reason || '').toLowerCase();
      const q = search.toLowerCase();
      if (!name.includes(q) && !empId.includes(q) && !reason.includes(q)) return false;
    }
    return true;
  });

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const statusPill = (status: string) => {
    const map: Record<string, { bg: string; text: string; label: string }> = {
      approved: { bg: 'bg-emerald-50 border-emerald-200', text: 'text-emerald-700', label: 'Approved' },
      pending: { bg: 'bg-amber-50 border-amber-200', text: 'text-amber-700', label: 'Pending' },
      rejected: { bg: 'bg-red-50 border-red-200', text: 'text-red-700', label: 'Rejected' },
      cancelled: { bg: 'bg-slate-100 border-slate-200', text: 'text-slate-600', label: 'Cancelled' },
      withdrawn: { bg: 'bg-slate-100 border-slate-200', text: 'text-slate-600', label: 'Withdrawn' },
      on_hold: { bg: 'bg-violet-50 border-violet-200', text: 'text-violet-700', label: 'On Hold' },
      cancel_requested: { bg: 'bg-orange-50 border-orange-200', text: 'text-orange-700', label: 'Cancel Req.' },
    };
    const s = map[status] || { bg: 'bg-slate-100 border-slate-200', text: 'text-slate-600', label: status };
    return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${s.bg} ${s.text}`}>{s.label}</span>;
  };

  const fmtDate = (d: string) => { try { return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }); } catch { return d; } };
  const fmtDays = (l: any) => {
    if (l.halfDay) return '0.5';
    if (l.chargeableDays != null) return String(l.chargeableDays);
    return String(getDaysBetween(l.startDate, l.endDate, new Set()));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-slate-100">
        <h3 className="text-base font-medium text-slate-700 flex items-center gap-2"><FiUsers className="w-4 h-4 text-emerald-500" /> Team Leaves</h3>
      </div>

      {/* Filters bar */}
      <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap items-center gap-3">
        {/* Search */}
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search employee, ID, reason…"
          className="h-8 px-3 rounded-lg border border-slate-200 text-xs w-56 outline-none focus:ring-2 focus:ring-blue-500/20"
        />
        {/* Leave type filter */}
        <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className="h-8 px-2 rounded-lg border border-slate-200 text-xs bg-white">
          <option value="">All Leave Types</option>
          {leaveTypes.map(lt => <option key={lt.id} value={lt.id}>{lt.code} — {lt.name}</option>)}
        </select>
      </div>

      {/* Status tabs */}
      <div className="px-5 py-2 border-b border-slate-100 flex gap-1">
        {(['all', 'approved', 'pending', 'rejected', 'cancelled'] as const).map(s => (
          <button key={s} onClick={() => setStatusFilter(s)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize ${statusFilter === s ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-100'}`}>
            {s} <span className="ml-1 opacity-60">({counts[s]})</span>
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
            <tr className="border-b border-slate-200">
              <th className="px-4 py-2.5 text-left text-[10.5px] font-bold text-slate-500 uppercase">Employee</th>
              <th className="px-4 py-2.5 text-left text-[10.5px] font-bold text-slate-500 uppercase">Leave Type</th>
              <th className="px-4 py-2.5 text-left text-[10.5px] font-bold text-slate-500 uppercase">Dates</th>
              <th className="px-4 py-2.5 text-center text-[10.5px] font-bold text-slate-500 uppercase">Days</th>
              <th className="px-4 py-2.5 text-left text-[10.5px] font-bold text-slate-500 uppercase">Reason</th>
              <th className="px-4 py-2.5 text-left text-[10.5px] font-bold text-slate-500 uppercase">Applied</th>
              <th className="px-4 py-2.5 text-left text-[10.5px] font-bold text-slate-500 uppercase">Approver</th>
              <th className="px-4 py-2.5 text-center text-[10.5px] font-bold text-slate-500 uppercase">Status</th>
            </tr>
          </thead>
          <tbody>
            {paginated.length === 0 ? (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400 text-sm">No leave requests found.</td></tr>
            ) : paginated.map(l => (
              <tr key={l.id} className="border-b border-slate-100 hover:bg-slate-50/40">
                {/* Employee */}
                <td className="px-4 py-3 whitespace-nowrap">
                  <p className="text-[12.5px] font-semibold text-slate-800">{l.employee?.firstName || ''} {l.employee?.lastName || ''}</p>
                  <p className="text-[10.5px] text-slate-400">{l.employee?.employeeId || ''}</p>
                </td>
                {/* Leave Type */}
                <td className="px-4 py-3 whitespace-nowrap">
                  <p className="text-[12px] font-semibold text-slate-700">{l.leaveType?.name || '—'}</p>
                  <p className="text-[10px] text-slate-400">{l.leaveType?.code || ''}</p>
                </td>
                {/* Dates */}
                <td className="px-4 py-3 whitespace-nowrap text-[11.5px] text-slate-600">
                  {fmtDate(l.startDate)} – {fmtDate(l.endDate)}
                  {l.halfDay && <span className="block text-[10px] text-slate-400">Half day</span>}
                </td>
                {/* Days */}
                <td className="px-4 py-3 text-center text-[12px] font-semibold text-slate-700">{fmtDays(l)}</td>
                {/* Reason */}
                <td className="px-4 py-3 text-[11.5px] text-slate-600 max-w-[200px] truncate" title={l.reason}>{l.reason || '—'}</td>
                {/* Applied */}
                <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500">
                  {l.createdAt ? new Date(l.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—'}
                </td>
                {/* Approver */}
                <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500">
                  {l.approvedBy ? 'Approved' : l.currentApproverId ? 'Pending' : '—'}
                </td>
                {/* Status */}
                <td className="px-4 py-3 text-center">{statusPill(l.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination footer */}
      <div className="px-5 py-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
        <span>Showing {paginated.length > 0 ? (page - 1) * PAGE_SIZE + 1 : 0}–{(page - 1) * PAGE_SIZE + paginated.length} of {filtered.length} leave requests</span>
        {totalPages > 1 && (
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(1)} disabled={page === 1} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">First</button>
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">‹ Prev</button>
            <span className="px-2 font-bold text-slate-700">{page} / {totalPages}</span>
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">Next ›</button>
            <button onClick={() => setPage(totalPages)} disabled={page === totalPages} className="px-2 py-1 rounded border border-slate-200 text-[10px] font-bold disabled:opacity-40 hover:bg-slate-50">Last</button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function LeavePage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="animate-spin w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full" /></div>}>
      <LeavePageContent />
    </Suspense>
  );
}
