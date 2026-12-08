import { redirect } from 'next/navigation';

// /leave/adjustments — REMOVED per user request.
// Redirects to the main leave dashboard.
export default function AdjustmentsRedirect() {
  redirect('/leave');
}
