'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  FiRefreshCw, FiArrowLeft, FiUsers, FiInfo,
} from 'react-icons/fi';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import { ProxyManagementTab } from '@/app/(dashboard)/leave/approval-workflows/components/ProxyManagementTab';
import { getAuthHeaders, LeaveType, EmpOption } from '@/app/(dashboard)/leave/approval-workflows/components/shared';

export default function EmployeeProxyManagementPage() {
  const router = useRouter();
  const { user } = useAuthStore();
  const isAdmin = ['super_admin', 'tenant_admin', 'admin', 'hr_admin'].includes(user?.role || '');
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);

  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [employees, setEmployees] = useState<EmpOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [tabLoading, setTabLoading] = useState(false);
  const refreshFnRef = useRef<(() => void) | null>(null);

  const registerRefresh = useCallback((fn: () => void) => {
    refreshFnRef.current = fn;
  }, []);

  // Fetch shared data: employees + leave types
  const fetchSharedData = useCallback(async () => {
    setLoading(true);
    try {
      const sq = scopeQuery();
      const [empRes, ltRes] = await Promise.all([
        fetch(`/api/employees?limit=200&includePhotos=0${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() }),
        fetch(`/api/leave-types?limit=100`, { headers: getAuthHeaders() }),
      ]);
      if (empRes.ok) {
        const empData = await empRes.json();
        const empList: EmpOption[] = (empData.employees || []).map((e: any) => ({
          id: e.id,
          label: `${e.firstName || ''} ${e.lastName || ''}`.trim() || e.email || e.employeeId,
          email: e.email || '',
          employeeId: e.employeeId || '',
          department: e.department?.name || '',
          designation: e.designation?.title || '',
        }));
        setEmployees(empList);
      }
      if (ltRes.ok) {
        const ltData = await ltRes.json();
        setLeaveTypes(ltData.leaveTypes || ltData.data || []);
      }
    } catch { /* non-fatal */ }
    finally { setLoading(false); }
  }, [scopeQuery]);

  useEffect(() => { fetchSharedData(); }, [fetchSharedData]);

  const handleRefresh = () => {
    fetchSharedData();
    refreshFnRef.current?.();
  };

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="text-center">
          <FiUsers className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm text-slate-500">Proxy Management is available to HR/Admin roles only.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push('/employees')}
            className="text-slate-400 hover:text-slate-600"
            title="Back to Employees"
          >
            <FiArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Proxy Management</h1>
            <p className="text-sm text-slate-500 mt-1">Assign proxy approvers for leave requests — delegate approval authority during absences.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Redirect button to Leave Approval Workflows → Proxy tab */}
          <button
            onClick={() => router.push('/leave/approval-workflows?tab=proxy')}
            className="h-9 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 relative group"
            title="Open in Leave Approval Workflows"
          >
            <FiInfo className="w-4 h-4" />
            Open in Leave Module
            {/* Hover tooltip */}
            <div className="absolute bottom-full right-0 mb-2 px-3 py-2 bg-slate-800 text-white text-xs rounded-lg whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none shadow-lg z-50">
              Click to open Proxy Management in the Leave Approval Workflows page
              <div className="absolute top-full right-4 w-2 h-2 bg-slate-800 rotate-45 -mt-1" />
            </div>
          </button>
          <button
            onClick={handleRefresh}
            className="h-9 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <FiRefreshCw className={`w-4 h-4 ${loading || tabLoading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Proxy Management Tab component */}
      <ProxyManagementTab
        employees={employees}
        leaveTypes={leaveTypes}
        registerRefresh={registerRefresh}
        onLoadingChange={setTabLoading}
      />
    </div>
  );
}
