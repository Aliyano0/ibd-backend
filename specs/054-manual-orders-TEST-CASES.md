# 054 — Test cases (manual orders)

Automated files:

- `tests/integration/manual-order.db.test.ts` (8 cases, phase 2 COD, real local DB `ibd_test`)
- `tests/integration/manual-order-payment.db.test.ts` (6 cases, phase 3 bank transfer + reads)
- `tests/unit/manual-order-emails.test.ts` (2 cases, receipt-independent copy)
- `tests/unit/manual-order-variant-read.test.ts` (5 cases, staff variant visibility)
- `tests/unit/route-access.test.ts` updated for `POST /admin/orders`

Suite: **85 suites / 1515 pass** on local `ibd_test`. The rows marked **automated** are asserted by those tests; the rest are specified intent (some rely on existing web-order coverage).

## POST /admin/orders (COD, phase 2)

| #     | Case                                                                  | Expect                                                                                                                     | Status                                     |
| ----- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| TC-1  | Staff COD order, valid product + required shipping method             | `CONFIRMED`, `source=MANUAL`, `channel`, `createdByStaffId`, `paymentStatus=PENDING`, **no Payment row**, stock taken once | automated                                  |
| TC-2  | No `Idempotency-Key` header                                           | `400 IDEMPOTENCY_KEY_REQUIRED`                                                                                             | automated                                  |
| TC-3  | Same key + same body retried                                          | `replayed=true`, same order id, **stock not taken twice**, no re-sent email                                                | automated                                  |
| TC-4  | Same key + different body                                             | `422 IDEMPOTENCY_MISMATCH`                                                                                                 | automated                                  |
| TC-5  | `expectedTotal` wrong                                                 | `409` with recalculated totals                                                                                             | automated                                  |
| TC-6  | Missing `shippingMethodId`                                            | `400`                                                                                                                      | automated                                  |
| TC-7  | Product has active variants, no `variantId`                           | `400` (options required)                                                                                                   | automated                                  |
| TC-8  | **Moderator** sends `discountAmount>0`, `unitPrice` or `shippingCost` | `403`                                                                                                                      | automated                                  |
| TC-9  | Admin overrides the delivery fee                                      | allowed; `shippingCost` = override, `listShippingCost` = method's computed cost, total recalculated                        | automated                                  |
| TC-10 | Admin `unitPrice` override                                            | line `unitPrice` changed; `listUnitPrice` snapshot; subtotal/total recalculated                                            | automated (projection test)                |
| TC-11 | discount > goods subtotal                                             | `400`; discount>0 requires `discountReason`; zero final total allowed                                                      | automated                                  |
| TC-12 | **Route access**: no token / USER role                                | `401`/`403`; staff allowed                                                                                                 | automated (`route-access.test.ts`)         |
| TC-13 | No `email` (COD or transfer)                                          | no customer email; shop notice still sent; nothing fails                                                                   | automated (transfer)                       |
| TC-14 | `email` present (COD)                                                 | customer receipt + shop manual notice                                                                                      | specified (existing web receipt coverage)  |
| TC-15 | `postalCode` empty                                                    | allowed; no printing breaks                                                                                                | automated (fixtures use empty postal code) |
| TC-16 | No promo code field honoured                                          | ignored/not accepted                                                                                                       | automated                                  |
| TC-17 | Cancel later                                                          | stock restored once (existing restock)                                                                                     | specified (existing restock suite)         |
| TC-18 | Stock insufficient / race                                             | `400`, transaction rolls back, no partial order                                                                            | specified (existing atomic-stock suite)    |

## Bank transfer + verification (phase 3)

| #     | Case                                                     | Expect                                                                                                                                                                | Status                            |
| ----- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| TC-19 | Transfer **received**                                    | `CONFIRMED` + `PAID`; `Payment` row `PAID` with `amount`, `accountUsed`, `paidAt`, `verifiedAt`, `verifiedBy`; **no receipt**                                         | automated                         |
| TC-20 | Received transfer emails (email present)                 | customer `PAYMENT_APPROVED`, **never** `PAYMENT_PENDING_VERIFICATION`; shop manual notice                                                                             | automated                         |
| TC-21 | Transfer **not yet**                                     | `PENDING` + `PENDING`; `Payment` row `PENDING`, no receipt, no `verifiedAt`/`paidAt`                                                                                  | automated                         |
| TC-22 | Not-yet transfer emails (email present)                  | customer `PAYMENT_PENDING_VERIFICATION` with receipt-independent copy; shop manual notice                                                                             | automated (type) + copy unit test |
| TC-23 | No email                                                 | no customer email; shop notice still sent                                                                                                                             | automated                         |
| TC-24 | `verifyPayment` **approve** a no-receipt manual transfer | order `CONFIRMED`/`PAID`; payment `PAID` with `verifiedAt`/`verifiedBy`/`paidAt`; appears in verification history with `receiptUrl=null`; customer `PAYMENT_APPROVED` | automated                         |
| TC-25 | `verifyPayment` **reject** a no-receipt manual transfer  | order `PAYMENT_REJECTED`/`FAILED`; reason stored; customer `PAYMENT_REJECTED`; **no re-upload link** for a manual order                                               | automated (state) + copy rule     |
| TC-26 | Received transfer must pick an account                   | `400` when `paymentReceived=true` and no `paymentAccountSelected`                                                                                                     | automated by validator schema     |

## Reads (phase 3, §4.6)

| #     | Case                                                        | Expect                                                                                                                     | Status                      |
| ----- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| TC-27 | Customer `GET /orders`                                      | no `source`/`channel`/`createdByStaffId`/`createdByStaff`/`listShippingCost`/`discountReason`; no `listUnitPrice` on lines | automated                   |
| TC-28 | Customer `GET /orders/:id`                                  | same stripping; own order only                                                                                             | automated                   |
| TC-29 | Admin `GET /orders/:id`                                     | includes source/channel/createdByStaffId/createdByStaff name/list prices                                                   | automated                   |
| TC-30 | Admin `GET /admin/orders`                                   | includes source/channel/createdByStaffId/createdByStaff name                                                               | automated                   |
| TC-31 | Idempotent replay                                           | returns the same admin-shaped order                                                                                        | automated (phase 2)         |
| TC-32 | `GET /products/:productId/variants`                         | moderator/admin include inactive variants; visitor and USER do not; `?isActive` still honoured for staff                   | automated                   |
| TC-33 | Staff sells a **hidden product** or an **inactive variant** | accepted (stock still checked); web orders still reject inactive items                                                     | automated                   |
| TC-34 | Pending/history verification reads                          | include `source`; a manual transfer has `receiptUrl=null`                                                                  | automated (via order reads) |

## Not in this spec

Customer receipt-upload link for manual orders, editing a saved order, CSV import, invoices/sales/kits.

## Regression

All web order tests unchanged: **85 suites / 1517 pass** on local `ibd_test`. typecheck, format, build pass; `lint:ci` 0 errors / 285 warnings (cap 288).
