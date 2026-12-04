import { redirect } from 'next/navigation';
/** Joining-day operations live in the Onboarding module, not Preboarding. */
export default function PreboardingFormalitiesRedirect() {
  redirect('/preboarding');
}
