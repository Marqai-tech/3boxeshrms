'use client';

import {
  FiUser, FiUsers, FiShield,
} from 'react-icons/fi';

// ─── Auth header helper ───
// Reads the JWT from localStorage (if present) and returns standard
// headers including the Authorization bearer token. Used by every
// fetch call in the approval-workflows feature.
export function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

// ─── Shared domain types ───
export interface WorkflowTier {
  tier: number;
  approverType: string; // role name (dynamic)
  approverId?: string | null; // selected employee ID with that role
  label?: string;
}

export interface WorkflowConfig {
  id?: string;
  name: string;
  description?: string;
  leaveTypeId?: string | null;
  leaveTypeIds?: string[]; // multiple leave types selection
  isActive: boolean;
  tiers: WorkflowTier[];
  requireAllTiers: boolean;
  autoApproveShortLeave: boolean;
  shortLeaveMaxDays: number;
  skipDuplicateApprovers: boolean;
  rejectRequiresReason: boolean;
  notifyEmployeeEachStep: boolean;
  autoApproveOnTimeout: boolean; // auto-approve if escalation matrix exceeded
  timeoutAutoApproveHours: number; // hours before auto-approve kicks in
  // ─── Interconnected workflow toggles (QA spec Sections 5 & 7) ───
  // These map to the existing backend flags in lib/leave-workflow.ts:
  //   allowCancelAfterApproval → employee can raise cancellation on approved leaves
  //   allowApproverHold + allowDateProposal → HR/Admin can hold + propose new dates
  allowCancelAfterApproval: boolean;
  allowApproverHold: boolean;
  allowDateProposal: boolean;
  // BUG_264: policy for cancelling a leave whose period has already ended
  allowCancelAfterLeaveEnd: boolean;
  cancelWithinDaysAfterLeaveEnd: number | null;
}

export interface LeaveType { id: string; name: string; code: string; }

export interface EmpOption {
  id: string;
  name: string;
  email: string;
  role?: string;
  employeeId?: string;
  branch?: string;
  department?: string;
  designation?: string;
}

// Dynamic roles — derived from fetched employees at runtime
export const ROLE_OPTIONS: Array<{ value: string; label: string; icon: any }> = [
  { value: 'reporting_manager', label: 'Reporting Manager', icon: FiUser },
  { value: 'department_head', label: 'Department Head', icon: FiUsers },
  { value: 'hr_admin', label: 'HR Admin', icon: FiShield },
  { value: 'tenant_admin', label: 'Tenant Admin', icon: FiShield },
  { value: 'admin', label: 'Admin', icon: FiShield },
  { value: 'ceo', label: 'CEO', icon: FiShield },
  { value: 'manager', label: 'Manager', icon: FiUser },
  { value: 'employee', label: 'Employee', icon: FiUser },
];

export const DEFAULT_WORKFLOW: WorkflowConfig = {
  name: 'New Workflow',
  description: '',
  leaveTypeId: null,
  leaveTypeIds: [],
  isActive: true,
  tiers: [
    { tier: 1, approverType: 'tenant_admin', label: 'Tenant Admin' },
    { tier: 2, approverType: 'employee', label: 'Employee' },
  ],
  requireAllTiers: true,
  autoApproveShortLeave: false,
  shortLeaveMaxDays: 1,
  skipDuplicateApprovers: true,
  rejectRequiresReason: true,
  notifyEmployeeEachStep: true,
  autoApproveOnTimeout: false,
  timeoutAutoApproveHours: 48,
  allowCancelAfterApproval: true, // employees CAN cancel after approval
  allowApproverHold: true,        // HR/Admin CAN hold leave
  allowDateProposal: true,        // HR/Admin CAN propose new dates
  // BUG_264 defaults: past leaves CAN be cancelled, no time window
  allowCancelAfterLeaveEnd: true,
  cancelWithinDaysAfterLeaveEnd: null,
};
