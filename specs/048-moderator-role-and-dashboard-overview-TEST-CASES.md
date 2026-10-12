# Test cases — moderator role & dashboard overview (spec 048)

## Automated — all passing
| # | Case | File |
|---|---|---|
| A1 | For each staff route (9): no token → 401; USER → 403; MODERATOR and ADMIN pass the gate (validation-refused, nothing runs) | `tests/integration/role-permissions.http.test.ts` |
| A2 | For each admin-only route (9: users ×3, products ×3, categories, features ×2): 401 / USER 403 / MODERATOR 403 | same |
| A3 | ADMIN passes the admin-only gate (422 on empty body) | same |
| A4 | Moderator `REFUNDED` order status → 403; `REFUNDED` payment status → 403 | same |
| A5 | Role enum accepts `MODERATOR`, rejects unknown values | same |
| A6 | Last active admin cannot be demoted; allowed when another active admin exists; promote USER→MODERATOR; ADMIN→ADMIN fine; unknown user 404 | `tests/unit/admin-role-change.test.ts` |
| A7 | Karachi day helpers (a UTC evening is already tomorrow in Karachi) | `tests/unit/dashboard-overview.test.ts` |
| A8 | Overview: attention counts, today vs yesterday, 7/30 buckets with zero days ending on today, customer names, short numbers, best sellers, low stock order | same |

## Manual (dev backend + frontend, verified 2026-10-12)
| # | Steps | Expected |
|---|---|---|
| M1 | Moderator token: `GET /admin/dashboard/overview`, `/stats`, `/reports?type=sales`, `/products/low-stock`, `/orders` | 200 |
| M2 | Moderator token: `GET /admin/users`, `/admin/features` | 403 |
| M3 | Moderator `PUT /admin/orders/x/status {"status":"REFUNDED"}` | 403 |
| M4 | Admin `GET /admin/dashboard/overview?days=9` | 422 |
| M5 | Admin demotes the only admin (single-admin DB) | 403 |
| M6 | Admin `GET /admin/orders` with a row whose address is a JSON object | 200 (was 500) |
| M7 | Overview numbers vs the dev DB (yesterday 7 orders / Rs. 11,894) | match |
