import { redirect } from 'next/navigation';
/** Joining readiness is now automatic: documents approved + profile submitted. */
export default function PreboardingReadinessRedirect() {
  redirect('/preboarding');
}
