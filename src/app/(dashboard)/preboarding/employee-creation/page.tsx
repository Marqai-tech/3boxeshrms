'use client';

/**
 * Employee Creation — REDIRECTED (2026-12).
 *
 * The BRD-6 employee-creation workflow has been retired. The ONE path that
 * converts a candidate into a hired employee is Onboarding Review →
 * "Create Employee (Hired)":
 *   1. HR reviews and accepts the candidate's uploaded documents
 *   2. HR initiates BGV
 *   3. HR creates the employee — auto Employee ID (continues from the last
 *      Marq number), HR-set password, invitation emailed to the candidate
 *   4. The new hire's My Profile is auto-populated from the candidate portal
 */

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function EmployeeCreationRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/onboarding-review');
  }, [router]);

  return (
    <div className="flex items-center justify-center py-16">
      <div className="text-center max-w-md">
        <div className="w-14 h-14 rounded-full border-4 border-slate-200 border-t-emerald-500 animate-spin mx-auto mb-4" />
        <h2 className="text-lg font-semibold text-slate-800">Employee creation has moved</h2>
        <p className="text-sm text-slate-500 mt-2">
          Employees are now created from <span className="font-medium text-slate-700">Onboarding Review → Create Employee (Hired)</span> once the candidate&apos;s documents are reviewed and accepted. Redirecting you there…
        </p>
      </div>
    </div>
  );
}
