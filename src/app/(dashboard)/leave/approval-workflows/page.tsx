'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import {
  FiSettings, FiRefreshCw, FiCheck, FiUsers, FiExternalLink,
} from 'react-icons/fi';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import { WorkflowTab } from './components/WorkflowTab';
import { FormSettingsTab } from './components/FormSettingsTab';
import { ProxyManagementTab } from './components/ProxyManagementTab';
import { getAuthHeaders, LeaveType, EmpOption } from './components/shared';

type TabKey = 'workflow' | 'form-settings' | 'proxy';

const VALID_TABS: TabKey[] = ['workflow', 'form-settings', 'proxy'];

export default function ApprovalWorkflowsPage() {
  const { user } = useAuthStore();
  const isAdmin = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(user?.role || '');
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);

  // ─── Tab state via ?tab= query param (default: 'workflow') ───
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const rawTab = searchParams.get('tab');
  const activeTab: TabKey = (rawTab && VALID_TABS.includes(rawTab as TabKey)) ? (rawTab as TabKey) : 'workflow';

  const switchTab = (tab: TabKey) => {
    // Preserve other query params (e.g. tenant/company scope) and just set ?tab=
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', tab);
    router.push(`${pathname}?${params.toString()}`);
  };

  // ─── Shared data: employees + leave types (fetched once, used by workflow + proxy tabs) ───
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [employees, setEmployees] = useState<EmpOption[]>([]);
  const [loadingShared, setLoadingShared] = useState(true);

  const fetchShared = useCallback(async () => {
    setLoadingShared(true);
    try {
      const h = getAuthHeaders();
      const sq = scopeQuery();
      const sep = sq ? `&${sq}` : '';
      const [ltRes, empRes] = await Promise.all([
        fetch(`/api/leave-types?limit=100${sep}`, { headers: h }).catch(() => null),
        fetch(`/api/employees?limit=200&excludeManagement=0${sep}`, { headers: h }).catch(() => null),
      ]);
      if (ltRes?.ok) {
        const d = await ltRes.json();
        setLeaveTypes((d.data || []).filter((t: any) => t.status === 'active'));
      }
      if (empRes?.ok) {
        const d = await empRes.json();
        const emps: EmpOption[] = (d.employees || d.data || []).map((e: any) => ({
          id: e.id,
          name: `${e.firstName || ''} ${e.lastName || ''}`.trim(),
          email: e.email || '',
          role: e.user?.role || e.role || '',
          employeeId: e.employeeId || '',
          branch: e.branch?.name || '',
          department: e.department?.name || '',
          designation: e.designation?.title || '',
        }));
        setEmployees(emps);
      }
    } catch { /* ignore — child tabs will surface their own errors */ }
    finally { setLoadingShared(false); }
  }, [scopeQuery]);

  // Lazy-load shared data when entering the workflow or proxy tab.
  // The form-settings tab doesn't need employees or leave types, so we skip
  // the fetch when it's active (unless data is already loaded).
  useEffect(() => {
    if (!isAdmin) return;
    if (activeTab === 'form-settings' && employees.length === 0 && leaveTypes.length === 0) return;
    if (employees.length > 0 || leaveTypes.length > 0) return; // already loaded
    fetchShared();
  }, [isAdmin, activeTab, employees.length, leaveTypes.length, fetchShared]);

  // ─── Tab refresh registration: each tab registers its own refresh handler so
  // the page-level "Refresh" button can trigger the right fetch contextual to
  // the active tab. ───
  const refreshFnRef = useRef<(() => void) | null>(null);
  const [tabLoading, setTabLoading] = useState(false);

  const registerRefresh = useCallback((fn: () => void) => {
    refreshFnRef.current = fn;
  }, []);

  const handleRefresh = () => {
    // Refresh shared data (employees + leave types) AND the active tab's data.
    fetchShared();
    refreshFnRef.current?.();
  };

  // ─── Proxy Management feature flag ───
  // Tenant-wide toggle fetched from /api/leave/form-settings. When OFF, the
  // Proxy Management tab is hidden for everyone (including admins) and the
  // proxy-delegations API rejects all writes. We fetch this on mount so the
  // tab visibility reflects the current setting immediately.
  const [proxyMgmtEnabled, setProxyMgmtEnabled] = useState(true);
  useEffect(() => {
    let cancelled = false;
    const fetchFlag = async () => {
      try {
        const r = await fetch('/api/leave/form-settings', { headers: getAuthHeaders() });
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled) setProxyMgmtEnabled(d?.settings?.proxyManagementEnabled !== false);
      } catch { /* non-fatal — default to enabled */ }
    };
    fetchFlag();
    // Re-check on focus: if an admin just toggled the flag in another tab,
    // the sidebar / tab visibility should update when they come back here.
    const onFocus = () => fetchFlag();
    window.addEventListener('focus', onFocus);
    return () => { cancelled = true; window.removeEventListener('focus', onFocus); };
  }, []);

  // If the user is on ?tab=proxy but the feature was just disabled, bounce
  // them back to the workflow tab so they don't see a stale Proxy Management
  // screen with no ability to make changes.
  useEffect(() => {
    if (!proxyMgmtEnabled && activeTab === 'proxy') {
      switchTab('workflow');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proxyMgmtEnabled, activeTab]);

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="text-center">
          <FiSettings className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm text-slate-500">Approval workflows are available to HR/Admin roles only.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Leave Approval Workflows</h1>
          <p className="text-sm text-slate-500 mt-1">Configure multi-tier approval chains, SLAs, and workflow options for leave requests.</p>
        </div>
        <button
          onClick={handleRefresh}
          className="h-9 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <FiRefreshCw className={`w-4 h-4 ${(loadingShared || tabLoading) ? 'animate-spin' : ''}`} /> Refresh
        </button>
        {/* Redirect to Employee Module → Proxy Management page (with hover tooltip) */}
        {activeTab === 'proxy' && (
          <button
            onClick={() => router.push('/employees/proxy-management')}
            className="h-9 px-3 rounded-lg border border-blue-200 bg-blue-50 text-sm font-semibold text-blue-700 hover:bg-blue-100 flex items-center gap-1.5 relative group"
            title="Open Proxy Management in Employee Module"
          >
            <FiExternalLink className="w-4 h-4" />
            Open in Employee Module
            {/* Hover tooltip */}
            <div className="absolute bottom-full right-0 mb-2 px-3 py-2 bg-slate-800 text-white text-xs rounded-lg whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none shadow-lg z-50">
              Opens the Proxy Management page in the Employee module — manage proxy approvers from the employee directory
              <div className="absolute top-full right-4 w-2 h-2 bg-slate-800 rotate-45 -mt-1" />
            </div>
          </button>
        )}
      </div>

      {/* ─── Child tabs ─── */}
      <div className="flex gap-1 border-b border-slate-200">
        <button
          onClick={() => switchTab('workflow')}
          className={`px-4 py-2.5 text-sm font-bold border-b-2 transition-colors ${activeTab === 'workflow' ? 'border-blue-500 text-emerald-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
        >
          <FiSettings className="w-4 h-4 inline mr-1.5" /> Approval Workflow
        </button>
        <button
          onClick={() => switchTab('form-settings')}
          className={`px-4 py-2.5 text-sm font-bold border-b-2 transition-colors ${activeTab === 'form-settings' ? 'border-blue-500 text-emerald-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
        >
          <FiCheck className="w-4 h-4 inline mr-1.5" /> Application Form Settings
        </button>
        {proxyMgmtEnabled && (
          <button
            onClick={() => switchTab('proxy')}
            className={`px-4 py-2.5 text-sm font-bold border-b-2 transition-colors ${activeTab === 'proxy' ? 'border-blue-500 text-emerald-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
            <FiUsers className="w-4 h-4 inline mr-1.5" /> Proxy Management
          </button>
        )}
      </div>

      {/* ═══ Active tab content ═══ */}
      {activeTab === 'workflow' && (
        <WorkflowTab
          employees={employees}
          leaveTypes={leaveTypes}
          registerRefresh={registerRefresh}
          onLoadingChange={setTabLoading}
        />
      )}
      {activeTab === 'form-settings' && (
        <FormSettingsTab
          registerRefresh={registerRefresh}
          onLoadingChange={setTabLoading}
        />
      )}
      {activeTab === 'proxy' && (
        <ProxyManagementTab
          employees={employees}
          leaveTypes={leaveTypes}
          registerRefresh={registerRefresh}
          onLoadingChange={setTabLoading}
        />
      )}
    </div>
  );
}
