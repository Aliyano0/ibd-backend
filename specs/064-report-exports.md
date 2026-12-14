# 064 — Report exports and revenue rule (backend)

**Status:** built 2026-12-14, not released. API: [064-report-exports-API.md](./064-report-exports-API.md). Tests: [064-report-exports-TEST-CASES.md](./064-report-exports-TEST-CASES.md). Storefront half: `ibd-frontend/specs/062-admin-reports.md`. Progress: [064-Progress.md](./064-Progress.md).

## 1. Why

The storefront's new Reports page (spec 062) needs two things the admin report endpoints do not do today (`GET /admin/reports`, `src/services/admin.service.ts`, `src/controllers/admin.controller.ts`).

## 2. CSV export

`format=csv` is accepted by `reportsQuerySchema` but the controller answers JSON with the note "CSV export to be implemented". Build it:

- `type=sales`, `customers`, `inventory` each return `text/csv; charset=utf-8` with a `Content-Disposition: attachment; filename="sales-2026-12-01_2026-12-07.csv"` header (Karachi dates).
- One header row, one row per order, customer or product; the same columns as the screen tables. Numbers as plain numbers (no "Rs."), dates as ISO dates.
- Cells starting with `=`, `+`, `-` or `@` are prefixed with a quote so a spreadsheet does not run them (CSV injection); commas, quotes and line breaks are quoted.
- A small shared helper `src/utils/csv.ts` with unit tests (quoting, injection, empty list). Admin only, as the endpoint is today.

## 3. Revenue rule (needs the owner's answer, storefront spec 062 §6.1)

`generateSalesReport` and `generateCustomerReport` add up `order.total` for every order in the range, **cancelled ones included**. Recommended: leave cancelled orders out of revenue, average order value and `totalSpent`, and report the cancelled count in `ordersByStatus` as now (already there). Compare with how the dashboard overview counts revenue and use one shared helper so both agree. Changing the number is a visible change: note it in the release.

## 4. Size

Both reports return every row of the range, unpaged. The CSV carries them all by design. For the screen: keep the JSON as it is for now (the storefront pages 25 rows at a time in the browser), measure the response for a year of local test data, and add `page` and `limit` only if it is slow. Decision after measuring, recorded in the Progress file.

## 4a. Owner decisions and additions (2026-12-14)

- Cancelled orders are not revenue. The reports now use the dashboard's own rule (`REVENUE_STATUSES` in `src/services/order-filters.ts`): Confirmed, Processing, Shipped, Delivered. So Pending, Refunded and Payment Rejected orders are left out too, and the report agrees with the dashboard. Every order is still listed and counted by status.
- The customer CSV has e-mail and phone.
- New: filters by payment (collected, not collected), status and payment method on the dashboard, the order list and the sales report. "Not collected" is money still to come, so Cancelled, Refunded and Payment Rejected orders are never in it.
- The customer report and every CSV are admin only. Before, a moderator could call the customer report; no screen did.

## 5. Phases and tests

1. `src/utils/csv.ts` + tests.
2. CSV for the three report types + controller tests (headers, filename, injection, empty range, not admin).
3. Revenue rule + tests (cancelled excluded, dashboard agrees).
4. Size measurement.
5. Test-cases file `064-report-exports-TEST-CASES.md`, docs; gate: build, typecheck, lint, all tests.
