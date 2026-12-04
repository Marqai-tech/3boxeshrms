import { redirect } from 'next/navigation';
/** All candidates are visible inside every step tab — no separate list needed. */
export default function PreboardingCandidatesRedirect() {
  redirect('/preboarding');
}
