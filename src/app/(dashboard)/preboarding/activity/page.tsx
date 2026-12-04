import { redirect } from 'next/navigation';
/** The activity timeline is a small strip on the Dashboard now. */
export default function PreboardingActivityRedirect() {
  redirect('/preboarding');
}
