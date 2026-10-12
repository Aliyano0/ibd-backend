# API — feature switches & gift wrap (spec 047)

## GET /api/v1/store-settings  (public)
```json
{ "success": true, "data": { "features": { "giftWrap": false }, "giftWrapFee": 200 } }
```
Only what the storefront needs. Not rate-limited beyond the global limiter; cached 15 s server-side.

## GET /api/v1/admin/features  (admin)
```json
{ "success": true, "data": { "features": [ { "id": "giftWrap", "label": "Gift wrap", "description": "…", "enabled": false,
  "setting": { "label": "Gift wrap fee per product line", "unit": "Rs.", "value": 200, "min": 0, "max": 5000 } } ] } }
```

## PATCH /api/v1/admin/features/:id  (admin)
Body (at least one key; unknown keys → 422): `{ "enabled": true, "settingValue": 250 }`
200 → `{ "data": { "feature": { …as above, updated } } }` · 400 `INVALID_INPUT` (unknown feature, fee outside 0–5000, nothing to change) · 401/403 (not admin).

## Gift wrap on existing endpoints
| Endpoint | Added |
|---|---|
| `POST /cart/items` | `giftWrap?: boolean`, `giftMessage?: string ≤120` |
| `PUT /cart/items/:id` | `quantity?` (now optional), `giftWrap?`, `giftMessage?` — `giftWrap:false` also clears the message |
| `GET /cart` | per item `giftWrap`, `giftMessage`, `giftWrapFee` (reported as on only while the feature is on and the product allows it); `summary.giftWrapTotal` |
| `POST /orders` (guest `items[]`) | `giftWrap?`, `giftMessage?` per item; signed-in orders read the cart |
| `POST /orders/draft` | same per item; resume returns `giftWrap`, `giftWrapFee`, `giftMessage` per revalidated item and a `giftWrap` change when a wrap is no longer allowed |
| Order responses | `giftWrapTotal`; items: `giftWrap`, `giftWrapFee`, `giftMessage`, `wrappedAt` |
| Product responses / admin create+update | `giftWrapAvailable` |

Errors (400): *"Gift wrap is not available right now"* (switch off) · *"Gift wrap is not available for "<product>""* (product disallows).

## PATCH /api/v1/admin/orders/:orderId/items/:itemId/wrapped  (admin)
Body `{ "wrapped": true }` → `{ "data": { "id", "giftWrap": true, "giftWrapFee": 200, "giftMessage": "…", "wrappedAt": "2026-10-11T…" } }` (`wrapped:false` → `wrappedAt:null`). 400 if the line was not ordered with wrap · 404 if the item is not on that order.

## GET /api/v1/admin/orders?giftWrap=pending  (admin, moderator)
Adds one optional filter to the existing admin order list: `giftWrap=pending` → only orders with a gift-wrapped line not yet marked wrapped, on orders in **CONFIRMED** or **PROCESSING**. `giftWrap=any` → every order with a gift-wrapped line, any status, wrapped or not (`status` still filters normally). Any other `giftWrap` value → 422. Combines with `status` (only those two statuses can match), `page`, `limit` (max 100), `sortBy`, `sortOrder`. Response shape is unchanged (`{ orders, pagination }`).
