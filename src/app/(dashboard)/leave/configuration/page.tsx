import { redirect } from 'next/navigation';

// /leave/configuration — REMOVED per user request.
// Redirects to the main leave dashboard.
export default function ConfigurationRedirect() {
  redirect('/leave');
}
