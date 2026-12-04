import { redirect } from 'next/navigation';
/** Candidate detail lives inside each step tab's workspace now. */
export default function PreboardingCandidateDetailRedirect() {
  redirect('/preboarding/documents');
}
