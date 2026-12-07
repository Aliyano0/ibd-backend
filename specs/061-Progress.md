# 061 — Progress: shared code instead of repeated code (backend)

Spec: [061-shared-code-refactor.md](./061-shared-code-refactor.md) · Storefront: `ibd-frontend/specs/058-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Audit, steps B1–B7, checks | ✅ done | 2026-12-03 | Owner decisions 2026-12-06 in spec §6 |
| 1. B1a | Exact order copies → `order-shared.ts` | ✅ done | 2026-12-06 | Five copies deleted (compared as identical by syntax tree); gate green |
| 2. B2 | Product listing in one place; unused functions removed | ✅ done | 2026-12-06 | `getProducts`, `getProductBySlug` and their helpers deleted (285 lines); live file renamed `product-listing.service.ts`; gate green. Browser check done 2026-12-06 |
| 3. B4 | Shared order field schemas | ✅ done | 2026-12-06 | `validators/shared/order-fields.ts`; drafts now use the Pakistani phone rule (spec §6); 23 new cases; gate green |
| 4. B5 | Shipping-method update schema from create | ✅ done | 2026-12-06 | `createSchema.partial()` plus the two clearable fields; 22 cases pinned first; gate green |
| 5. B3 | One `startSession` for password and Google sign-in | ✅ done | 2026-12-06 | In `auth.service.ts`; takes the user only (sessions store no request details, so no `meta`); gate green |
| 6. B6 | Named selects, pagination helper | ✅ done | 2026-12-06 | `CART_INCLUDE`, `FIRST_IMAGE`, three admin blocks; `generatePaginationMeta` used by six services (payment lists keep their own key order); `campaign.service` already named its blocks; gate green |
| 7. B7 | One `SaleTargets` type | ✅ done | 2026-12-06 | 8 written-out copies (the plan counted 9) are one type in `pricing.service.ts`; types only; gate green |
| 8. B1b | Web checkout steps use the shared functions | ✅ done | 2026-12-06 | Pins first, then four commits; two shared functions were stale and are rewritten (spec §10); gate and browser checkout after each |
| + Fix | Sales and customer reports take dates (spec §8) | ✅ done | 2026-12-06 | Asked for by the owner; its own commit; 10 new cases; gate green. Open items to discuss: spec §9 |
| + D3 | Refresh tokens carry a random id (spec §9) | ✅ done | 2026-12-06 | Own commit; two sign-ins in one second now both work; unit and database tests; gate green |
| + D4 | Report periods start at 00:00 Karachi time | ✅ done | 2026-12-06 | `utils/karachi-time.ts`; also the pending-payments "today" filter; numbers change, release note needed; full suite under `TZ=UTC` |
| + D1, D5, D2 | Stats, order list and users list take their query as real dates and booleans | ✅ done | 2026-12-06 | One commit each; shared `report-date.ts`; the stats endpoint is kept (PRD lists it) |
| + D6, D8, D9 | Two unused functions deleted; payment lists use the pagination helper; wider test margin | ✅ done | 2026-12-06 | One commit each |
| D7 | `inStock` flag against the stock count | ⏳ open follow-up | 2026-12-07 | Built, tested and withdrawn by the owner after a second opinion; nothing on any branch. Findings and the recommended redo (database triggers, switch split from the derived value) in spec §11 |

State 2026-12-06: **all backend steps (B1–B7) done**, committed on `refactor/shared-code`, not pushed, not released.
Spec §9 items D1–D6, D8, D9 done the same day (own commits). The storefront steps (frontend spec 058) were all done on 2026-12-07. D7 is an open follow-up (spec §11).

## Release note: report periods now start at 00:00 Karachi time (spec §9 D4, D5)

**Released 2026-12-08** (backend `3eb6781`, deploy run 47903265358). For the shop owner and staff who read the admin dashboard and reports.

**What changed.** The "Today", "This month" and "This year" figures in the admin dashboard and the sales and customer reports used to start at midnight on the *server's* clock. The production server runs on UTC, so a "day" began at 05:00 Karachi time. They now start at **00:00 Karachi time**, the same day boundary the dashboard already used elsewhere. "Last 7 days" is unchanged (still the last 7 × 24 hours).

**What you will notice.**
- An order placed between **00:00 and 05:00 Karachi time** now counts in its own day. Before, it was counted in the previous day.
- Because of that, the daily figures for a given day can be a little higher than the same day looked before the release, and the previous day's a little lower. Month and year totals shift only for orders in the five hours after midnight on the first day of the month or year.
- Nothing is lost or double counted: the orders are the same, only the day they belong to moved. Figures read **before** the release will not match the same day read after it by exactly those night-time orders.
- The "Today" filter on the pending bank-transfer list follows the same rule.
- When you pick dates yourself (`startDate` / `endDate`), a plain date now means the whole Karachi day, from 00:00 to 23:59:59. Before, the end date stopped at its start, so the last day of a range was left out of the sales and customer reports and the admin order list.

**What did not change.** Order totals, stock, payments, the storefront and customers' own order lists. No data was rewritten: this only changes which orders a report counts.

**Checked.** Unit tests of the day, month and year starts under three server time zones (UTC, Karachi, New York), database tests with orders just inside and outside each Karachi day, and the full suite under `TZ=UTC`, the production zone (see TEST-CASES D4-1, D5-1, R-1).
