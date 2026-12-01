# 055 — Courier tracking API

Part of spec 055. Storefront partner: `ibd-frontend/specs/052-courier-tracking.md`. Implemented 2026-12-01 on `feat/courier-tracking` (cut from `feat/manual-orders`).

## Data
`Shipment { id, orderId, courierCode, courierName, trackingNumber, trackingUrl?, source, externalId?, createdByStaffId?, createdAt, updatedAt }`, table `shipments`, indexes on `order_id` and `(courier_code, tracking_number)`. `source` is `MANUAL` today; `API` is reserved. Newest row is current; a re-send adds a row. Every write goes through `services/courier/courier.service.ts`, never directly to Prisma. `Order.trackingNumber` is synced from the current shipment for older readers. `Order.shippedEmailSentAt` is an internal email marker and is never returned.

`services/courier/` holds the `CourierProvider` interface, a registry keyed by `courierCode`, and the single `manual` provider. Its `trackingUrl()` returns `null` (no public link format yet); a real provider adds a file, secrets, a signed `/webhooks/courier/:code` and a status mapping. No provider columns exist yet. `courierCollectAmount(order)` returns `order.total` for unpaid COD (`COD` and `paymentStatus !== PAID`) and 0 otherwise — one tested function for the future booking call.

## `PUT /admin/orders/:orderId/shipment`
**Staff only** (`ADMIN` or `MODERATOR`). Body (all values trimmed):

| Field | Rule |
|---|---|
| `courierName` | required, 1–60 characters |
| `trackingNumber` | required, 1–80, only letters, numbers, spaces, `-`, `/` |
| `trackingUrl` | optional, `https://` only, no spaces, max 2048 |

- Default: edits the **current (newest)** shipment in place, or creates the first one. `?newShipment=true` inserts a new row (re-send). A first call with no shipment always creates.
- `Order.trackingNumber` is written in the same transaction. `courierCode` is always `"manual"`, `source` is `MANUAL`, `createdByStaffId` is the signed-in staff member. Internal fields are never returned.
- `404` if no order; `400` if the order is `CANCELLED` or `REFUNDED`; `422` on validation errors (including `http:`, `javascript:` or unsafe links).
- Answer: the full admin-shaped order (same shape as `GET /orders/:orderId` for staff) including `shipment`.

## `PUT /admin/orders/:orderId/status` (change)
**Staff only** (refund remains admin-only). Existing `status`/`notes` behaviour is unchanged. New optional field:

```json
{ "status": "SHIPPED", "shipment": { "courierName": "Speedy", "trackingNumber": "PK-123", "trackingUrl": "https://..." } }
```

Shipment fields use **identical validation**, only when `status === "SHIPPED"`, and are saved in the same transaction as the claim/status change. `shipment` with any other status → `422`. Shipping without tracking stays allowed (omit `shipment`). Cancelled/refunded orders refuse a shipment with `400`.

## `GET /admin/orders/courier-names`
**Staff only.** Answer `{ "success": true, "data": { "names": ["Alpha", "Beta"] } }` — distinct saved courier names, ascending, max 100, for the storefront datalist. Read-only, no cache.

## `shipment` in order answers
Admin (`GET /admin/orders`, staff `GET /orders/:orderId`, both write answers), account (`GET /orders`, `GET /orders/:orderId`) and guest tracking (`POST /orders/track`) include:

```json
"shipment": { "courierName": "Speedy", "trackingNumber": "PK-123", "trackingUrl": "https://..." }
```

`null` when there is no shipment. No `id`, `orderId`, `courierCode`, `source`, `externalId`, `createdByStaffId` or timestamps. The synced top-level `trackingNumber` remains for existing readers. `shippedEmailSentAt` is stripped from all answers.

## Emails (spec 055 §6, owner-approved)
- **Shipped** (`EmailType.ORDER_SHIPPED`): sent once when an order with a tracking number first becomes `SHIPPED`, or when the number is first added while shipped, if the order has an email. `Order.shippedEmailSentAt` is claimed atomically; no address = no send and no marker. Email failures are logged and never fail the update.
- **Delivered**: the existing once-only delivery email now also shows courier name and, when present, a **Track parcel** `https://` link.
- Every dynamic value in both templates is HTML-escaped (including item names, address lines and the shipped/delivered links); only a validated absolute `https://` address becomes an `href`. Mailer is off in tests; nothing was sent to customers.

## Rollout
Additive migration `20261201030000_courier_tracking` was checked against `prisma migrate diff` and applied to the local `ibd_test` database (Docker `ibd-local-db` on 127.0.0.1:5433) with `prisma migrate deploy`; the full 88-suite / 1548-test suite passed there. No remote database was touched; staging/production rollout still needs the owner's go-ahead. No feature switch was added (owner decision 2026-12-01).
