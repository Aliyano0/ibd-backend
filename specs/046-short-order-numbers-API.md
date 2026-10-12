# API — order numbers & guest tracking (spec 046)

## The two numbers
| Field | Example | Purpose |
|---|---|---|
| `displayNumber` | `IBD-QK418` | Shown to people; typed into Track Order |
| `orderNumber` | `cmuoxklji0002p6zpqjka76ee` | Unguessable reference: payment proof (XPay `orderNumber` + email), legacy links |

`displayNumber`: `IBD-` + two letters from `ABCDEFGHJKLMNPQRSTUVWXYZ` (no I, O) + three digits; random; unique.

## POST /api/v1/orders/track  (public)
Request:
```json
{ "email": "sara@example.com", "orderNumber": "ibd-qk418" }
```
`orderNumber` accepts: `IBD-QK418`, `ibd-qk418`, `IBDQK418`, `#QK418`, `QK 418`, **or** the long reference.
The email is matched case-insensitively against the guest email or the account email.

200 — sanitised order (no payment details, no admin notes):
```json
{ "success": true, "data": { "id": "…", "orderNumber": "cmu…", "displayNumber": "IBD-QK418", "status": "CONFIRMED", "paymentMethod": "COD", "items": [], "shippingAddress": {}, "subtotal": 100, "total": 100, "trackingNumber": null, "estimatedDelivery": null, "deliveredAt": null, "createdAt": "…" } }
```
404 — **always** `"Order not found or email does not match"` (wrong number, wrong email, unknown order are indistinguishable).
422 — `email` not an email / `orderNumber` empty.
429 — `RATE_LIMIT_EXCEEDED`: more than 5 requests / 15 min per IP, **or** more than 10 *failed* lookups / hour for that email. `error.details.retryAfter` is in seconds.

## Where `displayNumber` also appears
`POST /orders` and `GET /orders`, `/orders/:id`, admin order lists and details (full order objects) · `GET /payments/pending-verification` and verification history · XPay payment-status view (`displayNumber`, nullable) · promo-code stats (`recentOrders[].displayNumber`) · admin reports (`orders[].displayNumber`).

## Emails
Subjects and bodies use `displayNumber` ("Order IBD-QK418 …"); tracking links are `/track-order?orderNumber=IBD-QK418`. Orders created before short numbers were backfilled, so `displayNumber` is never null for stored orders; the code still falls back to `orderNumber` defensively.
