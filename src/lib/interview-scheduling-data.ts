export interface SchedulingApplicant {
  id: string;
  candidateName: string | null;
  candidateEmail: string | null;
  status: string;
  jobPostingId: string;
  jobPosting: {
    id: string;
    title: string;
    interviewPlan?: string | null;
    department?: { id: string; name: string } | null;
  };
}

export interface SchedulingInterview {
  id: string;
  jobApplicationId: string;
  date: string;
  status: string;
  round?: number | null;
}

interface SchedulingPayload {
  jobPostings: Array<{
    id: string;
    title: string;
    interviewPlan?: string | null;
    department?: { id: string; name: string } | null;
    applications: Array<Pick<SchedulingApplicant, 'id' | 'candidateName' | 'candidateEmail' | 'status'>>;
  }>;
  interviews: SchedulingInterview[];
}

let cachedPayload: SchedulingPayload | null = null;
let cacheExpiresAt = 0;
let pendingRequest: Promise<SchedulingPayload> | null = null;
let cachedToken: string | null = null;
let pendingToken: string | null = null;

function authHeaders(token: string | null) {
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export function loadInterviewSchedulingData(): Promise<SchedulingPayload> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  if (cachedPayload && cachedToken === token && Date.now() < cacheExpiresAt) return Promise.resolve(cachedPayload);
  if (pendingRequest && pendingToken === token) return pendingRequest;

  const request = fetch('/api/recruitment?view=scheduling', { headers: authHeaders(token), cache: 'no-store' })
    .then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to load scheduling data');
      cachedPayload = data as SchedulingPayload;
      cachedToken = token;
      cacheExpiresAt = Date.now() + 30_000;
      return cachedPayload;
    })
    .finally(() => {
      if (pendingRequest === request) {
        pendingRequest = null;
        pendingToken = null;
      }
    });

  pendingRequest = request;
  pendingToken = token;
  return pendingRequest;
}

export function prefetchInterviewSchedulingData(): void {
  void loadInterviewSchedulingData().catch(() => undefined);
}
