# 054 — Manual orders API

Part of spec 054. Storefront partner: `ibd-frontend/specs/051-manual-orders.md`.

## `POST /admin/orders`
Staff manual order. **Staff only** (`requireStaff`: `ADMIN` or `MODERATOR`). Per-user rate limit `manualOrderLimiter` (30/15min, successful not counted).

**Header (required):** `Idempotency-Key: <UUID>`. Missing → `400 IDEMPOTENCY_KEY_REQUIRED`. Same key + same body → replay (no stock, no re-sent email), admin-shaped order. Same key + different body → `422 IDEMPOTENCY_MISMATCH`. In-progress → `409`. Stale claim (>2min) retaken; failed attempts release the claim; daily cleanup 24h. **Scope = `staff:<staffUserId>`.**

**Body:**
```json
{
  "channel": "WHATSAPP|MESSENGER|PHONE|IN_STORE|OTHER",
  "fullName": "string", "phoneNumber": "string", "email": "optional",
  "addressLine1": "string", "addressLine2": "optional", "city": "string",
  "state": "Sindh", "postalCode": "optional",
  "items": [{ "productId": "string", "variantId": "optional", "quantity": 1, "unitPrice": "admin-only optional", "giftWrap": "optional", "giftMessage": "optional" }],
  "shippingMethodId": "required",
  "shippingCost": "admin-only optional override; the method cost is snapshotted in listShippingCost when it differs",
  "discountAmount": "admin-only optional, <= goods subtotal", "discountReason": "required when discount>0",
  "paymentMethod": "COD|BANK_TRANSFER", "paymentReceived": false, "paymentAccountSelected": "bank|easypaisa|jazzcash|nayapay (required when paymentReceived)",
  "notes": "optional", "expectedTotal": "required number >= 0"
}
```
- `unitPrice` 0+, ≤2 decimals; `listUnitPrice` snapshots catalogue price when an admin overrides.
- **Moderator** sending `unitPrice`/`shippingCost`/`discountAmount` → `403`. **Admins** only.
- `expectedTotal` mismatch → `409` with recalculated totals. No promo codes. No account creation. Never match-attach an account. `postalCode` may be empty. No XPAY_ONLINE.
- A received bank transfer needs `paymentAccountSelected`; a not-yet transfer may omit it.

### Payment results (spec 054 §4.4)
| Choice | Order | Payment row |
|---|---|---|
| COD | `CONFIRMED`, `paymentStatus=PENDING` | **None** (today's COD behaviour); collect with `PUT /admin/orders/:orderId/payment-status` |
| Bank transfer, received (`paymentReceived=true`) | `CONFIRMED`, `paymentStatus=PAID` | `PAID`, `amount`, `accountUsed`, `paidAt`, `verifiedAt`, `verifiedBy` = staff member; **no receipt** |
| Bank transfer, not yet (`paymentReceived=false`) | `PENDING`, `paymentStatus=PENDING` | `PENDING`, no receipt; settle later through `verifyPayment` |

Stock is taken once atomically; restored on cancel. `shippingMethodId` required. Options required when a product has active variants. Admin-shaped response; idempotent replay returns the same admin-shaped order.

### Reading orders (spec 054 §4.6)
- **Admin answers** (`GET /admin/orders`, `GET /admin/orders/:orderId` via `GET /orders/:orderId` for staff) include `source`, `channel`, `createdByStaffId`, `createdByStaff` (`{ id, fullName }`), `listShippingCost`, `discountReason` and each line's `listUnitPrice`.
- **Customer answers** (`GET /orders`, `GET /orders/:orderId`) strip those staff-only fields. Guest tracking is a whitelist and never exposed them.

## Emails (decision 6)
Always sent to the shop: dedicated `sendManualOrderAdminNotification` saying "manual" + channel (and whether a bank transfer is already received). Customer email **only if `email` is present**:
- COD → order receipt.
- Bank transfer **received** → payment-approved confirmation (never the pending-verification email).
- Bank transfer **not yet** → pending-verification email with **receipt-independent copy** (no claim that a receipt was uploaded).

Nothing fails when there is no email. Web templates are unchanged.

## Verification of a no-receipt manual transfer
`verifyPayment` works without a receipt: approving sets the order `CONFIRMED`/`PAID`, the payment `PAID` with `verifiedAt`/`verifiedBy`/`paidAt`, and adds it to `GET /admin/payments/verification-history`. Rejecting sets `PAYMENT_REJECTED`/`FAILED`; for a manual order the customer email **does not** offer a receipt re-upload link (there is no customer upload path). Admin verification is the only route to settle it.

`GET /admin/payments/pending-verifications` and `GET /admin/payments/verification-history` carry `source` (`WEB`/`MANUAL`) per entry, so the dashboard can say "Review payment" instead of "View receipt" and never offer a receipt that was never uploaded (`receiptUrl` stays `null`).

## Related staff reads
`GET /products`, `GET /products/:id`, `GET /products/:productId/variants` (**staff-accessible**: admins and moderators see inactive variants; visitors get active only), `GET /admin/orders`, `PUT /admin/orders/:orderId/status`, `PUT /admin/orders/:orderId/payment-status`.
