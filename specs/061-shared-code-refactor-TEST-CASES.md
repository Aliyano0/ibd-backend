# 061 — Test cases: shared code instead of repeated code (backend)

Spec: [061-shared-code-refactor.md](./061-shared-code-refactor.md) · Local only: unit and integration suites on
`ibd_test`, API answers on `ibd_local` (Docker, port 5455), outside services blank.

## 1. Gate run after every step

| # | Check | Expected |
|---|---|---|
| G1 | `npm run typecheck` | no errors |
| G2 | `npm run format:check`, `npm run lint:ci` | clean, no warnings |
| G3 | `npm test` with the local database | all suites pass, none skipped |
| G4 | `npm run build` (from an empty `dist`) | succeeds |
| G5 | Recorded API answers against `main` (spec §7), from a server the gate started itself | identical |

Baseline on `main` before the work (2026-12-06): 127 suites, 2,281 tests, all passed.

**G5 for B1a, B2, B4, B5, B3 and B7:** the per-step comparisons were invalid (an old server answered them, spec §7).
Rerun correctly on the code after B7: the 151 answers of `main` unchanged ✅.

## 2. B1a — exact order copies

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B1a-1 | `ORDER_OPTION_ADVICE`, `parseAddress`, `ORDER_CREATE_USER_SELECT`, `ORDER_CREATE_INCLUDE`, `shapeCreatedOrder` compared by syntax tree (comments ignored) before deleting | identical in both files | ✅ identical |
| B1a-2 | Gate G1–G5 | green | ✅ 127 suites, 2,281 tests; API answers: see the correction in spec §7 |

## 3. B2 — product listing in one place

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B2-1 | Search of `src`, `tests`, `scripts`, `prisma` for `getProducts` and `getProductBySlug` of `product.service.ts`; every importer of that file listed | no caller (the routes use the controller's names, which call the optimized functions) | ✅ none |
| B2-2 | Helpers left unused afterwards (`attachSaleInfoToProduct(s)` and their types, three imports) found by `tsc` and ESLint | removed until both are clean | ✅ |
| B2-3 | Category expansion for the product list | only in `product-filters.ts` | ✅ (the two category pages keep their own single-category lookup) |
| B2-4 | Gate G1–G5 | green | ✅ 127 suites, 2,281 tests; API answers: see the correction in spec §7 |

First gate run failed one test, `manual-order-payment.db` "customers never see staff-only manual-order fields"
(idempotency claim not found). Cause: `manual-order.db.test.ts` cleaned up with `scope startsWith "staff:"`, deleting the
claims of the suite running beside it. Test-only fix, committed separately; the next full run passed.

## 4. B4 — shared order fields

File: `tests/unit/order-fields.validator.test.ts` (23 cases), written and run **before** the move: 15 passed on the old
code, and exactly the 8 draft phone cases failed.

| # | Case (web order and checkout draft) | Expected | Result 2026-12-06 |
|---|---|---|---|
| B4-1 | `0300 123-4567` on shipping and billing | stored `+923001234567`; country `Pakistan` | ✅ (draft: new) |
| B4-2 | `+92 300 1234567`, `923001234567`, `3001234567` | `+923001234567` | ✅ (draft: new) |
| B4-3 | empty, `12345`, `call me`, a UK number | `Invalid Pakistani phone number` on that address | ✅ (draft: new) |
| B4-4 | Empty address fields | one message per field, unchanged | ✅ |
| B4-5 | Empty product id, quantity 0, bad guest email | unchanged messages | ✅ |
| B4-6 | Unknown fields in an address or line | dropped | ✅ |
| B4-7 | Manual order phone | same rule | ✅ |
| B4-8 | Gate G1–G5 | green | ✅ 128 suites, 2,304 tests; API answers: see the correction in spec §7 |

## 5. B5 — shipping-method update schema

File: `tests/unit/shipping-method.validator.test.ts` (22 cases), all passing on the old code **before** the change.

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B5-1 | Full method, create and update | every field kept, unknown fields dropped | ✅ |
| B5-2 | A bad value in every field | the same nine messages in the same order | ✅ |
| B5-3 | `null` | allowed for the free-shipping fields in both; for description and display order only in an update | ✅ |
| B5-4 | `{}` | accepted by update (adds nothing); create names its four required fields | ✅ |
| B5-5 | Gate G1–G5 | green | ✅ 129 suites, 2,326 tests; API answers: see the correction in spec §7 |

## 6. B3 — one session start

Pins added to `google-auth-library.test.ts` and `token-revocation.db.test.ts` and run **before** the move (13/13).

| # | Case, for password and Google sign-in | Expected | Result 2026-12-06 |
|---|---|---|---|
| B3-1 | New session row | no raw refresh token; its SHA-256 hash; expires in 7 days | ✅ |
| B3-2 | Access token | carries id, email, role, token version | ✅ |
| B3-3 | Answer | password login returns id, email, name, role; Google returns the user without the password | ✅ |
| B3-4 | Refresh, logout, legacy sessions, revocation | unchanged (`token-revocation.db`) | ✅ |
| B3-5 | Gate G1–G5 | green | ✅ 129 suites, 2,327 tests; API answers: see the correction in spec §7 |

A real Google sign-in needs production (spec 060 §6); it stays a release check.

## 7. B7 — one `SaleTargets` type

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B7-1 | Search for the written-out shape | only the type itself (1 in `pricing.service.ts` and 7 in `sale.service.ts` before; the plan said 9) | ✅ |
| B7-2 | Gate G1–G5 | green | ✅ 129 suites, 2,327 tests; API answers: see the correction in spec §7 |

## 8. B6 — named blocks and one pagination answer

File: `tests/unit/pagination.test.ts` (4 cases).

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B6-1 | `generatePaginationMeta` (unused until now) | keys `total, page, limit, totalPages`, the order the lists always sent | ✅ |
| B6-2 | Cart read and cart create | one `CART_INCLUDE`; replaced by syntax tree match | ✅ |
| B6-3 | Gate G1–G5 | green | ✅ 130 suites, 2,331 tests; 172 answers identical |

The first full run failed one timing case, `db-stall-timeouts` "answers 503 within its bound" (5,743 ms against 4,500
under the load of the whole suite). It passed 8/8 alone and in the next full run.

## 9. Browser and live local checks after B1a–B7 (2026-12-06)

Local API built from the branch on `ibd_local`, storefront `next dev` (unchanged code), headless Chromium at 375 px,
Sentry blocked. Test orders and drafts removed and stock restored afterwards.

| # | Case | Result |
|---|---|---|
| E-1 | Product list and a product page | ✅ render, no sideways scroll |
| E-2 | Guest cash-on-delivery order typed with `0300 1234567` | ✅ placed (Rs. 1,900); stored `+923001234567` |
| E-3 | The checkout draft saved at the payment step | ✅ `POST /orders/draft` 201; both addresses stored `+923001234567` |
| E-4 | Draft sent straight to the API with a UK number and with `call me`; then `0300 7654321` | ✅ 422, 422, 201 (`+923007654321`) |
| E-5 | Admin signs in and creates a WhatsApp manual order | ✅ created (Rs. 1,200), `source` MANUAL |
| E-6 | Customer password login, then refresh | ✅ 200, 200; session holds only a 64-character hash, 7 days |

Seen, not part of this spec: the local product `hot-glue-gun` has `inStock` false with stock 92, and its page shows both
"Out of stock" and "In Stock". One image request answered 504 from the local image optimiser on the first run.
Not checked: a real Google sign-in (needs production).

## 10. Report dates (spec §8)

File: `tests/integration/admin-reports.db.test.ts` (10 cases, real admin route on `ibd_test`, orders dated 1999). Run on
the old code first: 9 failed.

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| R-1 | Sales, `1999-06-01` to `1999-06-02`; orders at the first and last hour of those Karachi days and just outside | 200; only the two inside | ✅ |
| R-2 | The same day as start and end | that day's orders | ✅ |
| R-3 | Start and end with a time | taken as written | ✅ |
| R-4 | Customer report for the two days | 2 orders in period, Rs. 200, 4 orders in all | ✅ |
| R-5 | No dates, both reports | 200, `period` monthly | ✅ |
| R-6 | `1999-02-30`, `1999-13-01`, `yesterday`, empty | 422 "Invalid date" on `startDate` | ✅ |
| R-7 | Built API on `ibd_local`: both reports with `startDate=2025-01-01`; one day `2026-12-03`; `2025-02-30`; inventory | 200, 200 (27 orders), 200, 422, 200 | ✅ |
| R-8 | Gate G1–G5, against answers recorded the same hour from a separate build of `main` | green | ✅ 131 suites, 2,341 tests; 172 answers identical |

## 11. B1b — web checkout on the shared order functions

Pins: `tests/integration/web-order-pins.db.test.ts` (30 cases, 29 snapshots), written and passing **before** the first
move; the snapshot file is unchanged afterwards. `gift-wrap.db` now takes the shared settings lock, because both suites
set the shop-wide gift wrap switch.

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B1b-1 | Guest mixed order: option, wrapped line, brand sale, promo code, conditional delivery, note, saved draft | every column of order and lines, the answer and stock as recorded; draft removed, code counted once | ✅ |
| B1b-2 | The same from a signed-in cart, plus a stored wrap that is not allowed | as recorded; that wrap dropped; cart emptied | ✅ |
| B1b-3 | Guest asking for an account; separate billing address | as recorded | ✅ |
| B1b-4 | Four kinds of delivery price; unknown and closed method; wrong expected total | 200, 150, 200, 0; refusals as recorded | ✅ |
| B1b-5 | 10 guest and 9 cart refusals, including two lines that together exceed stock | same status and message, nothing written, no stock moved, cart kept | ✅ |
| B1b-6 | Gate G1–G5 after each of the four commits | green | ✅ 132 suites, 2,371 tests; 172 answers identical to `main` |
| B1b-7 | Browser, 375 px, after each commit: guest and signed-in cash-on-delivery order (on a copy of `ibd_local`) | both placed (Rs. 3,600 and Rs. 1,200), stock down by one each, no page errors, no sideways scroll | ✅ |
| B1b-8 | Ten guests buy the last three units at once (built API) | 3 × 201, 7 × 400 "placed simultaneously", stock 0, 3 orders | ✅ |
| B1b-9 | Admin creates a WhatsApp manual order in the browser, final build | created, `source` MANUAL | ✅ |

One gate run failed `manual-order-payment.db` "no email … the shop notice is still sent": a notice logged on 1 December
by an earlier run carried the same random order number. The test now counts only this run's notices (own commit).
Not checked: bank transfer and XPay in the browser (their order tests cover the service), and production.

## 12. §9 fixes (D1–D6, D8, D9)

Each fix has tests that fail without it (checked by taking the fix out).

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| D3-1 | `tests/unit/auth-token-version`: two refresh tokens for one user in one second; a token without `jti` | different tokens with a `jti`; the old token verifies | ✅ |
| D3-2 | `token-revocation.db`: two `login()` calls at once for one account | two sessions, two different tokens, both refresh | ✅ (fails with a 409 without the fix) |
| D3-3 | Built API, `TZ=UTC`, two concurrent `POST /auth/login` | 200 and 200, different refresh tokens | ✅ |
| D4-1 | `tests/unit/karachi-time`, run under `UTC`, `Asia/Karachi`, `America/New_York`: day, month and year starts, an order at 02:00 Karachi time, 1 April 03:00 Karachi time (still 31 March in UTC), 1 January 01:00 Karachi time; `reportPeriodStart` for every period, `custom` and missing | same answers in every zone | ✅ |
| D4-2 | Full suite with `TZ=UTC` | green | ✅ 133 suites, 2,392 tests at that step |
| D1-1 | `admin-reports.db` "dashboard stats": `startDate=1999-06-01&endDate=1999-06-02` | 200; 2 orders; `dateRange` 1999-05-31T19:00:00.000Z to 1999-06-02T18:59:59.999Z | ✅ |
| D1-2 | Dates with a time; `period=daily` alone; `1999-02-30`, `yesterday` | taken as written; `period` daily; 422 "Invalid date" | ✅ |
| D5-1 | `admin-reports.db` "admin order list": `startDate=1999-06-01&endDate=1999-06-02`, with a time, `1999-02-30` | the two orders inside (incl. the last Karachi hour); the one order; 422 | ✅ (2 fail without the fix) |
| D2-1 | `admin-users-query.db`: `isActive=true`, `false`, none | only active; only inactive ("false" is not true); both | ✅ (2 fail without the fix) |
| D2-2 | `isActive=yes`, `1`, empty | 422 | ✅ |
| D1/D2/D4/D5 live | Built API on `ibd_local`, `TZ=UTC`: stats with `2025-01-01..2025-12-31` (range 2024-12-31T19:00Z to 2025-12-31T18:59:59.999Z), `2025-02-30`, users `isActive=true/false/maybe`, orders with plain days, report `period=daily` | 200, 422, 200, 200, 422, 200, 200 | ✅ |
| D6 | Typecheck and lint after deleting the two functions and the unused import | clean; no test used them | ✅ |
| D8 | Suite with the payment lists on the shared helper | green (only key order changes) | ✅ |
| D9 | `db-stall-timeouts` alone and in 5 full runs | green | ✅ |
| Gate | Typecheck, lint (0 warnings), prettier, build, full suite after every commit | green | ✅ last run 134 suites, 2,398 tests, 29 snapshots |

One commit (D2) was made while the full suite showed the `db-stall-timeouts` failure of D9: the failure is a timing
margin, unrelated to D2, and D9 fixed it in the next commit. D7 is not tested: nothing was changed.
