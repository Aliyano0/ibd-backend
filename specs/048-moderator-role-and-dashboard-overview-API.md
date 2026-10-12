# API — moderator role & dashboard overview (spec 048)

## Roles
`USER` · `ADMIN` · `MODERATOR`. `PUT /admin/users/:id/role` body `{ "role": "USER" | "ADMIN" | "MODERATOR" }` (admin only). `GET /admin/users?role=MODERATOR` filters.
Errors: 403 *"Cannot change the role of the last active admin"* · 404 user · 422 unknown role.

## Who may call what
| Group | Routes | Guard |
|---|---|---|
| Staff (ADMIN + MODERATOR) | `GET /admin/dashboard/stats`, `GET /admin/dashboard/overview`, `GET /admin/products/low-stock`, `GET /admin/reports`, `GET /admin/orders`, `PUT /admin/orders/:id/status`, `PUT /admin/orders/:id/payment-status`, `PATCH /admin/orders/:id/items/:itemId/wrapped`, `GET /admin/orders/pending-verification`, `POST /admin/orders/:id/verify-payment`, `GET /admin/orders/verification-history`, `GET /orders/:id` (any order), `POST /orders/:id/cancel` (any order) | `requireStaff` / `requireRole('ADMIN','MODERATOR')` |
| Admin only | everything else under `/admin/*` (users, products, variants, images, inventory, categories, shipping methods, promo codes, features) and the catalogue write routes | `requireAdmin` / `requireRole('ADMIN')` |
Status codes: no token **401** · `USER` on any admin route **403** · `MODERATOR` on an admin-only route **403** *"Insufficient permissions"* / *"Admin access required"*.
Admin-only exceptions inside staff routes: `status: "REFUNDED"` (order) and `paymentStatus: "REFUNDED"` → **403** *"Only an admin can mark … as refunded"* for a moderator.

## GET /api/v1/admin/dashboard/overview?days=7|30   (admin, moderator)
`days` optional, `7` (default) or `30`; anything else → 422.
```json
{ "success": true, "data": {
  "attention": { "receiptsToVerify": 0, "newOrders": 35, "giftWrapsToDo": 0, "lowStock": 0, "outOfStock": 0 },
  "today": { "orders": 0, "revenue": 0, "yesterdayOrders": 7, "yesterdayRevenue": 11894 },
  "trend": [ { "date": "2026-10-06", "orders": 0, "revenue": 0 }, "…one per Karachi day, oldest first…" ],
  "recentOrders": [ { "id": "…", "orderNumber": "cmv…", "displayNumber": "IBD-UU801", "status": "PENDING", "paymentMethod": "XPAY_ONLINE",
                      "total": 1649, "itemCount": 1, "customerName": "Guard Test Buyer", "createdAt": "…" } ],
  "topProducts": [ { "productId": "…", "name": "Notebook", "quantity": 12 } ],
  "lowStockProducts": [ { "id": "…", "name": "…", "slug": "…", "stockQuantity": 0, "lowStockThreshold": 5 } ],
  "customers": { "registeredAccounts": 7, "guestOrdersLast30Days": 77 } } }
```
`customerName`: account name → shipping name → "Guest". Amounts are rupees (numbers). Dates are ISO strings; `trend[].date` is a Karachi calendar day.
