# 064: Test cases — report exports and revenue rule

Spec: [064-report-exports.md](./064-report-exports.md). Automated in `tests/unit/csv.test.ts`, `tests/integration/report-exports.db.test.ts` and `tests/integration/admin-reports.db.test.ts`.

| # | Do | Expect | Result 2026-12-14 |
|---|---|---|---|
| R1 | Sales report with orders in six statuses | Revenue from Confirmed and Delivered only; all six listed and counted | ✅ |
| R2 | Same days in the dashboard stats | Same revenue | ✅ |
| R3 | `payment=collected`, `uncollected`, with status and method | Same orders from the report and the order list | ✅ |
| R4 | `payment=uncollected&status=CANCELLED` | Nothing | ✅ |
| R5 | Unknown filter value | `422` | ✅ |
| R6 | Dashboard orders | Count and sum of every match, newest 8, guest names | ✅ |
| R7 | Customer report | Spent without cancelled orders; guests apart | ✅ |
| C1 | Sales CSV | File name, header row, every row, Karachi time | ✅ |
| C2 | Names with `=`, commas, quotes, line breaks | Not run as a formula; columns stay in place | ✅ |
| C3 | Customer CSV | E-mail and phone; `onlyWithOrders` respected | ✅ |
| C4 | Inventory CSV | `stockStatus` respected | ✅ |
| C5 | Period without orders | Header row only | ✅ |
| A1 | Moderator: customer report, any CSV | `403` | ✅ |
| A2 | Moderator: sales on screen, dashboard orders | `200` | ✅ |
| A3 | Customer | `403` | ✅ |
