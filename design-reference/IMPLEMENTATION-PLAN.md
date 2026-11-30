# Option A — Port Offer Module Redesign into the Real 3Boxes HRMS Codebase

## Goal
Apply the approved offer-module design upgrades from the sandbox prototype into the
real production codebase (deployed at https://3boxes-hrms-inky.vercel.app) on a
**feature branch**, so a Vercel Preview URL can be reviewed before merging.

## Constraints (hard rules)
1. Work on a new branch only — never push directly to main/production.
2. Preserve the real app's architecture: App Router routes, tenant context,
   auth/session handling, existing API layer, existing design tokens.
3. Match the real app's visual language (its green brand, dark sidebar, spacing)
   — the sandbox is a design reference, not a drop-in codebase.
4. No breaking changes to existing data models or API contracts; additive only.
5. Every change must compile and lint before push.

## Screen-by-screen mapping

| # | Real app route (current) | Sandbox reference (design-reference/sandbox-new) | Planned upgrade |
|---|--------------------------|--------------------------------------------------|-----------------|
| 1 | `/offers/dashboard` (Offer Dashboard: stat cards, pipeline, action cards, recent offers) | `v2-1-offer-dashboard.png` | Keep real data wiring; adopt sandbox stat-card layout, status tab row, and clearer "one status per offer" language. Add In pipeline / Awaiting candidate / Accepted / Closed summary row consistent with sandbox. |
| 2 | `/offers` (All Offers table) | `v2-1-offer-dashboard.png` (lower half) + `s11-offerdetail.png` | Keep filters/export/actions. Align row design: avatar chip, position + department, salary emphasis, status pill, chevron to detail. Ensure row click opens detail. |
| 3 | `/offers/create` (5-step wizard) | `v2-2-create-offer.png` | Keep the 5-step flow (it is good). Port sandbox touches: template chips row ("Start from a template"), green field validation states with "Looks good." feedback, submit-then-error pattern. |
| 4 | `/offers/templates` (Offer Letter Templates) | `v2-3-templates.png`, `v2-4-new-template.png` | Port template cards (FIXED / VARIABLE / TOTAL columns, validity + location chips, usage count badge, Use-in-offer + delete actions) and the live letter preview panel from the New Template form. Respect existing country-specific template model. |
| 5 | Offer detail (opened from All Offers) | `s11-offerdetail.png` | Offer summary card + salary breakdown block + Progress stepper (Draft → Approval → Sent → Response) + Next step card + History timeline, wired to the real offer status API. |
| 6 | `/offers/rules` (Offer Rules) | — | No redesign requested; leave untouched this round. |

## Execution steps once repo access is provided
1. Clone repo with provided token (read/write contents scope).
2. Identify stack: framework version, styling system, state/data patterns, the
   offer module's routes/components/API layer.
3. Create branch `feature/offer-module-redesign`.
4. Implement upgrades screen by screen (table above), smallest shippable diffs,
   reusing existing components/tokens wherever possible.
5. Run build + lint in the repo. Fix issues.
6. Commit in logical units with clear messages.
7. Push branch to origin.
8. Report branch URL + file-change summary; user opens PR / Vercel preview and
   reviews before merge.

## Reference material
- `design-reference/sandbox-new/` — target design (sandbox prototype screenshots)
- `design-reference/vercel-current/` — current production screens (baseline)

## Security notes
- Token must be fine-grained, scoped to THIS repository only, Contents: Read & Write,
  short expiry (7 days). Never the account password.
- Rotate the HRMS login password shared in chat (madhuri@marqaitech.com) after this task.
- Token will not be committed anywhere; used only for clone/push in this session.
