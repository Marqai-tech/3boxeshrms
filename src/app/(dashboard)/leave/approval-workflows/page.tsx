'use client';

/**
 * Leave Approval Workflows — standalone page.
 *
 * Renders the LeaveApprovalWorkflowConfig component directly — the bold
 * green theme with the workflow flow image, approval chain tiers, policy
 * rules, and the example configuration image. No extra tabs or headers.
 */

import { Suspense } from 'react';
import LeaveApprovalWorkflowConfig from '@/components/LeaveApprovalWorkflowConfig';

export default function LeaveApprovalWorkflowsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-400">Loading Leave Approval Workflows…</div>}>
      <LeaveApprovalWorkflowConfig />
    </Suspense>
  );
}
