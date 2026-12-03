# Deploy Confirmation — Attendance Policy Resolution (2026-12-03)

Production deployment explicitly carrying the confirmed attendance work.

## What is in this deployment

- **`26dc3e63` — `feat(attendance): policy scope resolution (employee scope → group → all, manual override, scheduled phase)`**
  — the confirmed attendance changes: wizard-scoped policies only in the employee
  policies dropdown, scope resolution (employee → group → All, shift-aware via the
  roster), manual admin override, scheduled-phase policies (`includeScheduled`).
- **`aa589e93`** — CI emergency-deploy workflow (inert; skips cleanly, no secret set).
- **`b466d3c`, `e19f975`, `5c9cbc6`** — latest work from the parallel session
  (leave module colors, recruitment Ops Console, leave UI reference update).

Every production deployment since `b466d3c` already contains `26dc3e63` in its
git history (verified by ancestry check); this commit exists so the deployment
list shows the attendance work by name instead of only inside those commits.

## Verification (production, via the app's own API)

- `GET /api/employees/:id/policies` returns the `attendanceRules` block
  (options with `matched` flags, `resolved` policy, `phase`, `source`).
- Round-trip test passed: created a temporary all-scope wizard policy →
  the employee dropdown listed it (`matched: true`, `resolved` → `phase:
  effective, source: scope`) → deleted it → dropdown returned to prior state.
- Note for testers: the dropdown lists the wizard policies of every company in
  the employee's **company group** (the tenant), mirroring the leave module.
  A policy saved under a sibling company of the tenant now reflects for all
  of the tenant's employees (scope permitting); the employee's own company is
  preferred when two otherwise-equal policies match. Policies from other
  tenants are never visible.
