# Recruitment Resume Viewer + HR Feedback to Candidate

Date: 2026-11-28
Repo: Marqai-tech/test-marqaitech (main) — commit 4ef3612
Deploy: Vercel project 3boxes-hrms (prj_pyuBbxJsBTDIgMhK2316OhwI2DZG)

## Reported issues (user, verbatim intent)
1. "view candidate profile with resume see resume view should work … all details also simple to look good"
2. "how hr can feedback response to candidate that is missing u impliment that also"
3. "after creating candidate profile after uploading resume when hr go to find candidate view profile there resume is not visible hr cannot see the resume"

## Root causes found
1. **Resume invisible to HR** — two independent causes:
   - Resumes are stored as base64 `data:application/pdf;base64,...` on
     `JobApplication.resume`. The UI rendered them via
     `<iframe src="data:...">` (Find Candidates) and
     `<a href="data:..." target=_blank>` (My Interviews / recruitment page).
     **Chrome blocks both** — PDF data URLs are not allowed in iframes and
     top-level navigation to data: URLs is blocked. Result: blank box / dead
     button even though the resume WAS in the DB.
   - Bulk list APIs (`/api/recruitment`, `/api/recruitment/candidate-search`,
     `/api/interviews/[id]/candidate-profile`) shipped the raw multi-MB data
     URLs in JSON. Vercel's 4.5 MB response cap truncates the payload once
     several resumes exist → applications appeared to have no resume at all
     (observed live: whole candidate list response at risk).
2. **No HR→candidate feedback channel** — `CandidateMessage` existed (portal
   notification feed) but only system events wrote to it; there was no HR
   composer and no API.

## What was implemented (commit 4ef3612)
- NEW `GET /api/recruitment/applications/[id]/resume` — streams the resume
  FILE (auth: staff JWT; `?download=1&name=` for attachment disposition).
  Handles data URLs (base64→binary) and plain https URLs (redirect).
- `candidate-search`, `/api/recruitment` GET, and `candidate-profile` APIs
  now return `resumeAvailable` / `resumeIsPdf` / `resumeName` instead of the
  raw data URL (payload 30 KB vs potential multi-MB).
- Find Candidates profile: resume card previews via fetch→Blob→objectURL
  iframe (inline PDF viewer), blob download with real filename; resume
  error surface; non-PDF message.
- My Interviews slide-over: "View Resume" inline preview + Download via the
  same endpoint (replaces the dead data-URL links).
- Recruitment page applications table: Download button now streams a blob.
- NEW `/api/recruitment/candidate-feedback` (GET history / POST send):
  stores CandidateMessage (senderRole 'hr', sender name resolved from the
  staff record since the JWT carries no name claim) + best-effort candidate
  email through the notification center using the catalog template
  `recruitment.candidate.status_changed` (feedback text rides in {{Reason}}).
- Find Candidates profile: "Feedback to Candidate" card — composer
  (0/4000 counter, Send button) + "Previously sent" history.
- `tenant-db.ts` getDb(): local dev hosts now mirror the test platform
  (`isLocalDevHost → TEST_TENANT_SLUG`) exactly like the login route did —
  otherwise local portal/apply writes went to the platform DB while HR
  screens resolved the test tenant.

## Verification (local dev against live Neon tenant_3boxes-hrms-demo)
- Careers page apply WITH resume upload (all 4 consents) → 201; row stored
  with resume + "Resume file: …" notes.
- HR Find Candidates → View Profile → View Resume → Chrome PDF viewer
  renders inside blob iframe (936×460); Download works.
- Feedback card: sent message → toast "email and a portal notification",
  history "Previously sent (1)"; NotificationDelivery row status 'sent'.
- Candidate portal (login-password) → Notifications page shows the HR
  message with unread dot, timestamp, sender.
- My Interviews: panel membership granted → Profile slide-over → View
  Resume inline preview works.
- Payload check: `/api/recruitment?limit=50` = 30.3 KB, zero data URLs,
  8 resumeAvailable:true flags.

## Test data left in demo tenant DB (intentional, showcases the fix)
- Applications w/ resume: test.resume.candidate@example.com (Manoj Kumar
  Verma), test.candidate.yj12r8@example.com (3 apps now carry the test PDF).
- CandidateMessage HR feedback rows for test.candidate.yj12r8@example.com.

## Local run notes
- `.env.local` (untracked): Neon platform DATABASE_URL + JWT_SECRET +
  TEST_TENANT_SLUG=3boxes-hrms-demo. Dev on :3000; host localhost maps to
  the demo tenant via the new isLocalDevHost branch.
- Demo HR login: admin@marqaitechgroup.com / MarqAI@2026 (tenant_admin).
- Portal login: test.candidate.yj12r8@example.com / Test@1234 (password was
  reset locally for testing).
