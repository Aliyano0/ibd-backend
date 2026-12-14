# 064: API changes

No migration. All need an access token.

## `GET /admin/reports`

`type=sales|customers|inventory`, `period`, `startDate`, `endDate` as before. New:

| Parameter | For | Meaning |
|---|---|---|
| `format=csv` | all | A file: `text/csv; charset=utf-8`, named for its Karachi days, e.g. `sales-2026-12-01_2026-12-14.csv` |
| `payment=collected\|uncollected` | sales | Paid, or still to come (never Cancelled, Refunded or Payment Rejected) |
| `status`, `paymentMethod` | sales | One order status, one payment method |
| `onlyWithOrders=true` | customers, CSV | Only customers with an order in the period |
| `stockStatus` | inventory, CSV | `IN_STOCK`, `LOW_STOCK` or `OUT_OF_STOCK` |

- Sales summary: `totalOrders` counts every order; `revenueOrders`, `totalRevenue`, `averageOrderValue`, `collected` and `uncollected` count Confirmed, Processing, Shipped and Delivered only. Each order also has `paymentStatus` and `customerName` (the name typed at checkout for a guest).
- Customers: `totalSpent`, `ordersInPeriod` and `averageOrderValue` follow the same rule, sorted by spent. The summary has `guestOrders` and `guestRevenue`.
- A moderator gets `403` for `type=customers` and for `format=csv`.
- CSV text starting with `=`, `+`, `-`, `@`, a tab or a line break gets a leading apostrophe, so a spreadsheet does not run it. This includes phone numbers such as `+92…`.

## `GET /admin/dashboard/orders` (new, admin and moderator)

`status`, `paymentMethod`, `payment`, as above. Answers `{ count, total, orders }`: how many match, what they add up to, and the newest 8. `orders` has the shape of the overview's `recentOrders`, which now has `paymentStatus` too.

## `GET /admin/orders`

Takes `payment` and `paymentMethod` as well.
