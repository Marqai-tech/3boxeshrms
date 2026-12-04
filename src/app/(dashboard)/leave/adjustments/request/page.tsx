import { redirect } from 'next/navigation';

// /leave/adjustments/request — REMOVED per user request.
// Redirects to the main leave dashboard.
export default function AdjustmentsRequestRedirect() {
  redirect('/leave');
}
