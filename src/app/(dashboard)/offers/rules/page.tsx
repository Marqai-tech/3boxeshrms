'use client';

/**
 * /offers/rules — CONSOLIDATED into Workflow Configuration.
 *
 * Offer approval levels + offer rules now live in ONE place:
 *   Recruitment → Workflow Configuration → "Offer Approvals & Rules"
 * (backed by GET/PUT /api/offers/workflow-config, same as before).
 * Old links redirect there so nothing breaks.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function OfferRulesRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/recruitment/workflow-config');
  }, [router]);
  return (
    <div className="min-h-[50vh] flex items-center justify-center">
      <div className="thb-card p-6 text-center max-w-md">
        <h1 className="text-sm font-bold text-thb-text-primary mb-2">Offer Rules have moved</h1>
        <p className="text-xs text-thb-text-muted">
          Offer approval levels and rules are now managed in{' '}
          <a href="/recruitment/workflow-config" className="text-emerald-600 font-semibold hover:underline">Workflow Configuration → Offer Approvals &amp; Rules</a>.
          Redirecting…
        </p>
      </div>
    </div>
  );
}
