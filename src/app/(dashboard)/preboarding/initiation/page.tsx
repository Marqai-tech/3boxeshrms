import { redirect } from 'next/navigation';
/** The old BRD initiation form is retired — Step 1 is now the simple "Send Invitation" tab. */
export default function PreboardingInitiationRedirect() {
  redirect('/preboarding/invitation');
}
