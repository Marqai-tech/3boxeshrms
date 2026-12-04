'use client';

/**
 * Leave Approval Workflows — standalone page (Task 87).
 *
 * The leave approval workflow editor used to live inside the Leave Policy
 * page's "Policy Rules & Approval Workflow" tab (and as a preview tab inside
 * Leave Settings). Per the Task 87 request ("keep the approver workflows and
 * configuration in all the modules separate and remove them from the current
 * options/configurations") it now has its own page + sidebar entry, mirroring
 * the attendance module's /attendance/approval-workflows page.
 *
 * The "Proxy Management" button in the header navigates to
 * /employees/proxy-management where HR can configure proxy approvers for
 * both Leave and Attendance modules using a unified toggle.
 */

import { Suspense } from 'react';
import { useRouter } from 'next/navigation';
import { FiUsers, FiChevronRight } from 'react-icons/fi';
import LeaveApprovalWorkflowConfig from '@/components/LeaveApprovalWorkflowConfig';

function LeaveApprovalWorkflowsContent() {
  const router = useRouter();
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-thb-text-primary">Leave Approval Workflows</h1>
          <p className="text-sm text-thb-text-secondary mt-1">
            Multi-tier approver routing, workflow options and leave policy rules — separate from Leave Settings.
          </p>
        </div>
        {/* Proxy Management redirect button with hover tooltip.
            Hover text explains what the page does so the user knows where
            they're going before clicking. */}
        <button
          onClick={() => router.push('/employees/proxy-management')}
          title="Proxy Management — Configure proxy approvers for Leave and Attendance. When an approver is on leave or unavailable, their pending approvals are routed to a designated proxy. Toggle between Leave and Attendance modules to manage proxy delegations and view required workflow fields."
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors shadow-sm group"
        >
          <FiUsers className="w-4 h-4" />
          <span>Proxy Management</span>
          <FiChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>
      <LeaveApprovalWorkflowConfig />
    </div>
  );
}

export default function LeaveApprovalWorkflowsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-thb-text-muted">Loading Leave Approval Workflows…</div>}>
      <LeaveApprovalWorkflowsContent />
    </Suspense>
  );
}
