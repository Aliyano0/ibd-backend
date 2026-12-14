# 064 — Progress: report exports and revenue rule (backend)

Spec: [064-report-exports.md](./064-report-exports.md) · Storefront: `ibd-frontend/specs/062-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Spec, open question on revenue (§3) | ✅ | 2026-12-07 | Answered 2026-12-14, see §4a |
| 1. CSV helper | `src/utils/csv.ts` | ✅ | 2026-12-14 | |
| 2. CSV endpoints | sales, customers, inventory | ✅ | 2026-12-14 | Reports moved to `src/services/report.service.ts` |
| 3. Revenue rule | One rule with the dashboard | ✅ | 2026-12-14 | `src/services/order-filters.ts` |
| 3a. Order filters | `GET /admin/dashboard/orders`; `payment`, `paymentMethod` on the order list and sales report | ✅ | 2026-12-14 | Asked for by the owner on 2026-12-14 |
| 4. Size measurement | | ✅ | 2026-12-14 | 3,000 orders in a year, locally: 0.9 MB of JSON in 57 ms, CSV 0.2 MB in 44 ms. No paging added. Vercel refuses answers over 4.5 MB, about 14,000 orders in one report: add paging before that |
| 5. Test cases and docs | | ✅ | 2026-12-14 | |
| Release | | ✅ | 2026-12-14 | `004a192` on the Space, before the storefront. No migration |

**Release note:** the figures on reports change. Cancelled, pending, refunded and rejected orders no longer count as revenue.
