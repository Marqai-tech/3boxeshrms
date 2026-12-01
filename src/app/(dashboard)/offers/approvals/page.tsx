'use client';

/**
 * /offers/approvals — Offer Approval Queue (Issue fix: approvers had no
 * approve/reject surface anywhere; the queue component was dead code).
 *
 * Renders <OfferApprovalQueue />, which self-fetches GET /api/offers/approvals
 * (row visibility per role is handled API-side: Tenant Admin / Admin / HR can
 * sign any level; finance_admin signs 'finance' levels; assignees their own)
 * and posts approve / reject / send-back to POST /api/offers/approvals.
 */
import { OfferApprovalQueue } from '@/components/hrms/offer-approval-queue';
import { BackButton } from '@/components/hrms/BackButton';

export default function OfferApprovalsPage() {
  return (
    <div className="space-y-5">
      <BackButton fallbackHref="/offers/dashboard" />
      <div>
        <p className="text-xs text-thb-text-muted mb-1">Recruitment / Offers / <span className="text-teal-600 font-semibold">Approvals</span></p>
        <h1 className="text-2xl font-bold text-thb-text-primary">Offer Approvals</h1>
        <p className="text-thb-text-secondary mt-1 text-sm">
          Sign each configured level (Workflow Configuration → Offer Approvals &amp; Rules). Tenant Admin / Admin / HR can act on any level; Finance Admin signs the Finance levels.
        </p>
      </div>
      <OfferApprovalQueue />
    </div>
  );
}
