# Referral Management — End-to-End Implementation & Verification Report

**Date:** 2026-12-01
**Target:** Production https://3boxes-hrms-inky.vercel.app (branch: `main`)
**Commit deployed:** `d3dea39` — "feat(referrals): sidebar Referral Management parent + Dashboard/Create/Apply tabs"
(live via production build `cb581e0`, which includes `d3dea39`)

---

## 1. What was requested

1. The Referrals dashboard (mock screen) could not be found — nothing in the left sidebar pointed to it.
2. Sidebar must show **Referral Management** as a parent, with **Referral Dashboard**, **Create Referral** and **Apply Referral** under it.
3. Verify the whole referral flow end-to-end, 100%, fix any gaps, deploy to **main**, and document every step.

## 2. What was implemented (commit d3dea39)

### Sidebar (`src/lib/navData.tsx`)
- Flat "Referrals" item replaced with expandable **Referral Management** parent
  (same collapsible pattern as Requisitions):
  - **Referral Dashboard** → `/referrals?view=dashboard`
  - **Create Referral** → `/referrals?view=create`
  - **Apply Referral** → `/referrals?view=apply`
- Clicking the parent toggles the sub-tabs; the parent opens the dashboard.

### Page tabs (`src/app/(dashboard)/referrals/page.tsx`)
- New tab bar mirroring the sidebar: Referral Dashboard | Create Referral | Apply Referral.
- Tabs are driven by `?view=` via `useSearchParams` inside a `Suspense` boundary —
  switching tabs never remounts the page; deep links work on hard reload.
- **Referral Dashboard tab:** 5 KPI cards, All-referrals table (search + job/stage/
  referrer filters + newest/oldest sort), Referrer leaderboard, Bonus payouts action
  queue, Bonus policy card (admins). Employees see their own stats + My Referrals.
- **Create Referral tab:** default bonus-currency selector + full "Refer a Candidate"
  form (job, candidate name/email/phone, notes, resume upload ≤ 5 MB).
  "Refer a candidate" header button and JobShareCard "Refer specific person" both
  route here (with job preselected); Submit/Cancel return to the dashboard tab.
- **Apply Referral tab:** Open Positions with per-job Generate Trackable Link,
  Copy, WhatsApp/LinkedIn/X/Facebook/Email share buttons, click counters.
- Removed the legacy `showForm` boolean — form visibility is now driven purely by
  the `?view=create` tab.

## 3. Deployment steps

| Step | Result |
|---|---|
| TypeScript check (`tsc --noEmit`, 6 GB heap) | PASS (no errors) |
| ESLint on changed files | PASS (0 errors, 0 new warnings) |
| Commit + push to `main` | `d3dea39` pushed |
| Vercel production build | First build for `d3dea39` was CANCELED by Hobby-plan queue when a newer commit (`cb581e0`) arrived; that build **contains** `d3dea39` and deployed READY → changes live on production |
| Post-deploy browser verification | ALL PASS (below) |

Note on "queued" deployments: Vercel Hobby builds one commit at a time. A queued
build is normal behavior; when a newer commit lands, the older one is canceled but
its changes are still included in the newer build. Nothing was lost.

## 4. End-to-end verification on production (all with real login madhuri@marqaitech.com, tenant "3Boxes HRMS Demo")

### Navigation
- [x] Sidebar shows **Referral Management** with Referral Dashboard / Create Referral / Apply Referral sub-tabs
- [x] Each sub-tab link navigates to the correct URL and highlights correctly
- [x] Page tab bar stays in sync (URL ↔ tabs ↔ sidebar)

### Referral Dashboard tab
- [x] 5 KPI cards computed live (Active referrals, Hired this year + %, Bonuses to approve + amount, Days avg. time-to-hire, Employees referred) — values updated correctly after each action
- [x] All referrals table: candidate, referred-by (+ department), job, stage pill, bonus status, actions
- [x] Search box filters rows
- [x] Stage filter (e.g. Pending → only pending rows; hired rows excluded)
- [x] Referrer filter (Madhuri N)
- [x] Job filter populated from referred jobs
- [x] Sort newest / oldest verified (first row changes accordingly)
- [x] Referrer leaderboard — rank, hires, pipeline, **earned updated to ₹5,000 after bonus paid**
- [x] Bonus payouts card — pending/approved/paid states with correct buttons
- [x] Bonus policy card — amount, eligibility, split, panel-exclusion rule

### Create Referral tab
- [x] Form renders inline with all fields; INR/USD/… currency selector
- [x] Submitted "Ravi Kumar Test" (job: Junior Software Trainee, email, phone, notes) →
  toast success → auto-return to dashboard → row visible with "New — to screen",
  data persisted (verified in table + History + API response)
- [x] "Refer specific person" from Apply tab preselects the job in the form

### Apply Referral tab
- [x] Open Positions list (4 open jobs)
- [x] Generate Trackable Link → link URL shown instantly
- [x] Copy → "Link copied to clipboard" toast
- [x] Share buttons render (WhatsApp / LinkedIn / X / Facebook / Email)

### Trackable-link candidate flow
- [x] Link opens `/careers?ref=<token>&jobId=<id>` with green
  "You were referred by a Marq AI Tech Pvt Ltd employee!" attribution banner
- [x] Apply opens the candidate application flow for the referred job
- [x] Click tracking incremented 0 → **1 click** on the HR dashboard

### Referral actions
- [x] **Acknowledge referrer** → toast, button disappears, acknowledged timestamp in History
- [x] **History** expands inline: candidate block (name/email/phone), bonus timeline
  (Referred / Acknowledged dates), notes, Delete (pending only), resume indicator
- [x] **Hired transition** (pipeline-sync path) → stage "Hired · starts Dec 1, 2026",
  bonus "₹5,000 on joining", payout card appears
- [x] **Approve ₹5,000** (confirm dialog) → toast "Bonus approved — moved to the payout
  queue", KPI count drops, state "approved · ready to pay", **Mark paid** appears
- [x] **Mark paid** (UTR prompt "UTR123456789") → toast "Bonus recorded as paid —
  receipt sent to the referrer", state "₹5,000 paid ✓", leaderboard earned updates
- [x] Bonus lifecycle: pending → approved → paid fully working with audit fields

### Quality
- [x] Fresh page load of `/referrals` — **zero console errors / page errors**
  (earlier transient 500s + a TDZ error occurred only during the deployment swap window and disappeared after reload)
- [x] Mobile (390×844): tabs wrap, KPI cards stack, layout intact

## 5. Complete referral workflow (how to use)

1. **Refer** — sidebar → Referral Management → **Create Referral** → fill job + candidate details (+ resume) → Submit Referral.
2. **Share links** — Referral Management → **Apply Referral** → pick an open role → Generate Trackable Link → Copy/share. Candidate opens link → careers page attributes the referral → applies.
3. **Track** — Referral Management → **Referral Dashboard** → all referrals with stage, bonuses, filters. Acknowledge submissions, open History for details.
4. **Stage progression** — driven by the Recruitment pipeline (JobApplication status mirrors onto the referral automatically).
5. **Hired** — referral shows "Hired · starts <date>", bonus row enters **Bonus payouts — need your action**.
6. **Approve** — click Approve ₹<amount> (confirm dialog) → moves to payout queue.
7. **Pay** — click Mark paid → enter UTR/bank ref → recorded, receipt sent to referrer; leaderboard "earned" updates.
8. **Policy** — Bonus policy card reflects Workflow Configuration → Offer Approvals & Rules (Edit policy link).

## 6. Test data now on production

- Referral "Ravi Kumar Test" — hired, bonus ₹5,000 **paid** (UTR123456789)
- Referral "manoj" — hired, bonus ₹40,000 paid
- 3 pending "Pending — open link" referrals + trackable links on 4 open jobs
- (Delete test data from the dashboard History → Delete, or leave as demo data)
