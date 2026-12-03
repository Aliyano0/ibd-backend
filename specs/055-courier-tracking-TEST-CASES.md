# 055 — Test case checkouts (courier tracking)

Implemented 2026-12-01 on `feat/courier-tracking`.

Automated files:
- `tests/unit/courier-tracking.test.ts` (10 cases: validation, provider seam, COD amount, fake-DB persistence and reads)
- `tests/unit/courier-shipped-email.test.ts` (6 cases: escaped email HTML and once-only trigger)
- `tests/unit/route-access.test.ts` (new staff routes)
- `tests/unit/order-tracking.test.ts` (updated mailer mock; guest tracking still passes)
- `tests/integration/courier-tracking.db.test.ts` (3 cases, real local `ibd_test`: SHIPPED-step save, safe track-order answer, re-send + distinct names)

**Suite status:** after starting the local Docker `ibd-local-db` (127.0.0.1:5433, `ibd_test`) and applying `20261201030000_courier_tracking` with `prisma migrate deploy`, the **full suite passed: 88 suites / 1548 tests**. The earlier unit-only run was 61 suites / 1135 tests (8 DB suites skipped). `prisma validate`, `format:check`, `typecheck`, `build`, `lint:ci` (286 warnings, limit 288) all pass. No remote database was used. The cases below marked "implemented" are covered by the new/pinned suites; the rows marked "specified" are intent verified through the code review rather than a dedicated case.

## API (§5)

| # | Case | Expect | Status |
|---|---|---|---|
| TC-1 | `PUT .../shipment` with valid fields | first row created; `courierCode=manual`, `source=MANUAL`, staff id stored; `Order.trackingNumber` synced; admin order returned | automated (service) |
| TC-2 | Second `PUT` without `?newShipment=true` | current row edited in place, no new row, number synced | automated (service) |
| TC-3 | `?newShipment=true` | new row inserted; newest row is current | automated (service) |
| TC-4 | `courierName` empty / >60; `trackingNumber` empty / >80 / `<script>` | `422` | automated (validator) |
| TC-5 | `trackingUrl` `http:`, `javascript:`, whitespace or >2048 | `422` | automated (validator) |
| TC-6 | valid `https://` link with surrounding spaces | trimmed and stored | automated (validator) |
| TC-7 | `CANCELLED` / `REFUNDED` order | `400` on shipment write | implemented (specified at DB level) |
| TC-8 | missing order | `404` | implemented |
| TC-9 | no token / USER / moderator / admin | `401` / `403` / allowed / allowed | automated (`route-access.test.ts`) |
| TC-10 | shipment fields on status other than `SHIPPED` | `422` | automated (validator) |
| TC-11 | `status=SHIPPED` with shipment fields | same validation, saved in one transaction, response carries `shipment` | implemented |
| TC-12 | `status=SHIPPED` with no shipment fields | ship without tracking allowed | implemented |
| TC-13 | `GET /admin/orders/courier-names` | distinct names ascending, staff only | implemented (service unit) |
| TC-14 | admin / account / track-order answers | `shipment { courierName, trackingNumber, trackingUrl }` or null; no internal fields; top-level `trackingNumber` retained | automated (`toPublicShipment` unit + guest track-order integration) |

## Courier seam and COD amount (§3–§4)

| # | Case | Expect | Status |
|---|---|---|---|
| TC-15 | provider registry | only `manual`, `trackingUrl()` returns null, unknown code → null | automated |
| TC-16 | unpaid COD | amount = `order.total` | automated |
| TC-17 | paid COD / any non-COD | amount = 0 | automated |
| TC-18 | migration columns and indexes | match `prisma migrate diff` output exactly; no provider-specific columns | verified against generated SQL |

## Emails (§6)

| # | Case | Expect | Status |
|---|---|---|---|
| TC-19 | first SHIPPED with a number and an address | one `ORDER_SHIPPED` email, marker claimed atomically | automated |
| TC-20 | marker already claimed | no second email | automated |
| TC-21 | no tracking number | no email, no marker | automated |
| TC-22 | no customer email | no email, no marker (a later address can still trigger) | automated |
| TC-23 | mailer throws | error logged, order update succeeds | automated |
| TC-24 | delivered email | shows courier name, tracking number and only an https link | implemented (shared builder) |
| TC-25 | shipped/delivered templates | names, order numbers, addresses, item names and links escaped; no raw `<script>` | automated |

## Still to verify after rollout (owner/local DB)
- Run `prisma migrate deploy` on the local `ibd-local-db` and the integration suites.
- Confirm the shipped email's rendered copy with the owner before enabling it in production.
- Confirm the storefront's responsive panels (frontend spec 052).
