# 057 — Timed discounts and campaigns: test cases

Spec: [057-timed-discounts-and-campaigns.md](./057-timed-discounts-and-campaigns.md)
API: [057-timed-discounts-and-campaigns-API.md](./057-timed-discounts-and-campaigns-API.md)
Phase covered: **BE 1** (pricing service, sales, campaigns, admin API, product
and web-order integration) **BE 2** (§10 below: listing price, boundaries, option prices) **BE 3a** (§11 below: quantity deals, spend and save) and **BE 3b** (§12 below: quote, order, cart, saved checkout, manual orders)
Last updated: 2026-12-02 (BE 1 tested end to end; **all cases below pass**, see §8)

Automated coverage added in this phase:

| File | What it covers |
|---|---|
| `tests/unit/pricing-service.test.ts` | `priceItem` / `priceItems` / `validateSaleValue`: percentage, fixed amount, rounding down, 1–90 boundaries, lower price wins, zero-or-below skipped, variant price, category targeting. |
| `tests/integration/campaign-sale.db.test.ts` | Real database: live category sale prices a product, preview output, window/switch/campaign liveness, campaign-window validation. |
| `tests/integration/campaign-sale-api.db.test.ts` | The real routers on a real database: admin campaigns C1–C10, admin sales S1–S18, switches and public reads F1–F9, product reads PR1–PR5, web orders O1–O7, and the §8 regressions. 49 tests. |
| `tests/unit/route-access.test.ts` | Every new admin and public route is listed with its access level (new routes cannot ship unclassified). |
| `tests/unit/store-settings.test.ts` | The four new switches are OFF until switched on. |

Run:

```bash
DATABASE_URL='postgresql://ibd:ibd_local_only@127.0.0.1:5433/ibd_local' \
DIRECT_URL='postgresql://ibd:ibd_local_only@127.0.0.1:5433/ibd_local' npm test
```

---

## 1. Pricing service

| # | Case | Expected |
|---|---|---|
| P1 | No live sale applies | `unitPrice = regularPrice`, `dealType = null`, `savingsPerUnit = 0` |
| P2 | 10% on 1000 | `unitPrice = 900`, savings `100` |
| P3 | 10% on 999 | `unitPrice = 899` (rounded **down**) |
| P4 | 15% on 199 | `unitPrice = 169` (169.15 → 169) |
| P5 | Fixed Rs. 125 off 500 | `unitPrice = 375` |
| P6 | Fixed amount equal to the price | skipped, `unitPrice = 500`, `dealType = null` |
| P7 | Fixed amount above the price | skipped, regular price |
| P8 | 15% vs Rs. 100 off on 1000 | 15% wins (`850`), `dealName` names it |
| P9 | 1% on 1000 | `unitPrice = 990` |
| P10 | 90% on 1000 | `unitPrice = 100` (not 99 — integer arithmetic) |
| P11 | 0% or 91% | skipped, regular price |
| P12 | Winning sale has an end date | `dealEndsAt` equals that date |
| P13 | Product has a variant | variant's own price is discounted, not the product's |
| P14 | Sale targets a category | only products in that category (and subcategories) are discounted |

## 2. Admin — campaigns

| # | Case | Expected |
|---|---|---|
| C1 | Create a campaign with name/slug/dates | `201`, campaign returned, `saleCount = 0` |
| C2 | Duplicate slug | `409 Conflict` |
| C3 | Reserved slug (`products`, `cart`, …) | `400` "reserved storefront route" |
| C4 | `endsAt` before `startsAt` | `400 End date must be after start date` |
| C5 | Update name/slug/hero/homepage/SEO | stored, returned |
| C6 | Update only `endsAt` to before the stored start | `400` |
| C7 | Switch off | `isActive = false`; its sales stop being live |
| C8 | Archive | `isActive = false`, `archivedAt` set; public reads can no longer return it |
| C9 | Copy | new campaign created **inactive** and **off the homepage** |
| C10 | Non-admin / signed-out caller | `401` / `403` |

## 3. Admin — sales

| # | Case | Expected |
|---|---|---|
| S1 | Create percentage sale on a category | `201`, `affectedProductCount` counts active products in the category (and subcategories) |
| S2 | Create fixed-amount sale on products | `201` |
| S3 | Empty targets | `400` "At least one target … is required" |
| S4 | Percentage 0 or 91 | `400` |
| S5 | Negative / zero fixed amount | `400` |
| S6 | `endsAt` before `startsAt` | `400` |
| S7 | Sale starts before its campaign | `400 Sale starts before its campaign starts` |
| S8 | Sale ends after its campaign | `400 Sale ends after its campaign ends` |
| S9 | Add a sale to an inactive campaign | `400 Cannot add a sale to an inactive campaign` |
| S10 | Update a sale's value/targets/dates | stored |
| S11 | Remove from campaign with `campaignId: null` | campaign link cleared |
| S12 | Copy a sale | new sale **inactive**, `campaignId = null` |
| S13 | Switch off | sale no longer live, stopped from pricing |
| S14 | Archive | `isActive = false`, `archivedAt` set |
| S15 | Preview on a 20% category sale | affected product shows old 1000 / new 800 / savings 200 |
| S16 | Preview overlap | another live sale reaching the same product appears in `overlappingSales` |
| S17 | Preview does not save anything | no new sale row |
| S18 | `GET /admin/sales/:id` for a missing id | `404` |

## 4. Feature switches and public reads

| # | Case | Expected |
|---|---|---|
| F1 | `timedSales` off (default) | `GET /sales` returns `[]`; `GET /campaigns` returns `[]`; `GET /campaigns/slug/:slug` → `404` |
| F2 | `timedSales` on | live sales and campaigns are returned |
| F3 | A sale whose `startsAt` is in the future | not in public sales, not used for pricing |
| F4 | A sale whose `endsAt` has passed | not in public sales, not used for pricing |
| F5 | A sale inside an **inactive** campaign | not used for pricing |
| F6 | A sale inside a campaign outside the campaign window | not used for pricing |
| F7 | End boundary: at exactly `endsAt` | sale is **not** live (end is exclusive) |
| F8 | Start boundary: at exactly `startsAt` | sale **is** live (start is inclusive) |
| F9 | Everything off | product list/page prices and orders behave exactly as before |

## 5. Product reads

| # | Case | Expected |
|---|---|---|
| PR1 | Live sale on a listed product | product has `regularPrice`, `salePrice`, `saleEndsAt`, `dealName` |
| PR2 | No live sale | `salePrice = null`, `regularPrice = price` |
| PR3 | Product page (`/products/:id` and `/products/slug/:slug`) | same four fields as the list |
| PR4 | Sale off / ended / out of window | no struck-through price, `salePrice = null` |
| PR5 | Variant price | sale price derives from the variant's own price |

## 6. Orders (web checkout)

| # | Case | Expected |
|---|---|---|
| O1 | One item with a live sale | `subtotal` uses the sale price; `unitPrice` is the sale price |
| O2 | Same item | `regularUnitPrice` keeps the pre-sale price; `dealType = "SALE"`, `dealName` set |
| O3 | Same order | `autoDiscountAmount` equals the saving; `autoDiscountName` names the sale |
| O4 | Same order total | `autoDiscountAmount` is **not** subtracted from the total a second time |
| O5 | No live sale | `autoDiscountAmount = 0`, `subtotal` and total unchanged |
| O6 | Sale switched off after a page was cached | the order is priced from the server's current state |
| O7 | Stock/variant checks | unchanged (still run after pricing) |

## 7. Regression

| # | Case | Expected |
|---|---|---|
| R1 | `GET /products` with no sale | identical amounts and shape as before (apart from the four extra fields) |
| R2 | Existing promo code | still applies through `discountAmount` |
| R3 | Manual order (phase 1) | still created; sale prefill is phase 3 |
| R4 | Route access suite | every new route is classified |
| R5 | Migration | applies cleanly; `prisma migrate diff` reports no drift |

## 8. Regressions found by testing (all fixed, all covered)

| # | Case | Expected |
|---|---|---|
| X1 | Sale on a **parent category**, product only in a subcategory | page, slug page, list and order all use the sale price (subcategories at any depth) |
| X2 | Sale on a subcategory | the parent's own products are **not** discounted |
| X3 | Sale on a **brand** | page, slug page, list and web order all use the sale price |
| X4 | Sale on a **hidden** brand | priced exactly the same everywhere (an order would be) |
| X5 | Fixed amount above 90 (Rs. 125 off) | `201`; product shows 875 off 1000 |
| X6 | Percentage 91, 0 or 0.5 on create | `422` |
| X7 | Update `value` 95 on a percentage sale, or switch type and value together | `400`; Rs. 200 off on a fixed sale is accepted |
| X8 | Product in three categories, sale on the third | still priced in the list (list loads only two categories per card) |
| X9 | Campaign slug `about`, `login`, `register`, `faq`, `track-order`, `bulk-order`, `sitemap`, `admin` | `400` reserved storefront route |
| X10 | `GET /products` (the list the storefront uses) | carries `regularPrice`, `salePrice`, `saleEndsAt`, `dealName`; sale state is decided on each read, not stored in the 5-minute list cache |

## 9. Results (2026-12-02, local Docker database)

| Check | Result |
|---|---|
| `npm test` | 95 suites, 1706 tests passed |
| `format:check`, `typecheck`, `build` | clean |
| `lint:ci` | 287 warnings, 0 errors (limit 288) |
| `prisma migrate diff` | no drift; migration applies cleanly |

**Not covered in this phase (by design, later phases):** sales starting or ending by the clock with no write
(BE 2), the quote, quantity deals, spend and save (BE 3), kits (BE 4). Sale prices are also **not yet** on
`/products/featured`, `/new-arrivals`, `/locally-manufactured`, the category product lists, the cart or
the wishlist; they are wired in BE 2 and BE 3 with the matching storefront phases. Keep `timedSales` off in
production until then.

## 10. BE 2: listing price, filter, sort, option prices, boundaries (2026-12-02)

Automated: `tests/integration/campaign-sale-api.db.test.ts` (L1–L7, O-opt), `tests/integration/deal-boundary.db.test.ts`,
`tests/unit/storefront-revalidate.test.ts`, and the unchanged-answers cases in `tests/unit/variant-selection.test.ts`.

| # | Case | Expected |
|---|---|---|
| L1 | Live category sale | `currentPrice` stored for each reached product, a subcategory product included; others stay empty |
| L2 | Switch the sale off | `currentPrice` cleared before the response returns |
| L3 | Switch Timed sales off | every `currentPrice` cleared |
| L4 | `minPrice`/`maxPrice` 700–900 with a 1000 product on 20% | the product matches on its sale price (800); a 950–1100 range no longer matches it; with no sale, 1000 matches 900–1100 |
| L5 | `price_asc` / `price_desc` with a 70% sale on one product | order follows sale prices (300, 400, 500, 800) and its reverse |
| L6 | Price sort and filter with nothing on sale | plain price order and range |
| L7 | Page 1 and page 2 of price sort | follow the sale-aware order |
| O-opt | Sale on a product with options | the option has `regularPrice` 600 / `salePrice` 480; `variantOptions.fromSalePrice` 480 on the page and the card; none of these fields appear while nothing is on sale |
| O-var | Quick view's option list `GET /products/:id/variants` | no sale: options unchanged; live sale: the option has `regularPrice` 600 / `salePrice` 480; switch `timedSales` off: plain again at once (regression found in the FE 2 browser run) |
| O-lists | Featured, new arrivals, locally made, category products | each carries `salePrice` |
| B1 | Next boundary | earliest future start or end among on, unarchived deals and campaigns; a campaign's own start and end count |
| B2 | Off, archived and past deals; an open-ended deal | no boundary |
| B3 | First ever start | records "now", handles nothing |
| B4 | Boundary passed while down | handled once on the next start, last boundary saved, second call does nothing |
| B5 | Next boundary in the future | nothing runs, nothing saved |
| B6 | Boundary at a start, then at an end | listing price set (800), then cleared |
| B7 | Refresh with nothing changed | nothing rewritten (`set: 0`) |
| S1–S5 | Storefront call | signs `timestamp.POST.path`; trailing slash in the address tolerated; skipped when address or secret missing; short secret refused; refusal and network failure return false and never throw |

Results (local Docker database): 97 suites, 1732 tests pass with `npm test -- --maxWorkers=3`. At the default 8 workers
two or three timing-sensitive tests (login hashing in `token-revocation.db`, the 2 MB body check in
`security-limits`) can exceed their 5-second limit on this WSL machine; they pass alone and with fewer workers.
`format:check`, `typecheck`, `build` clean; lint 287 warnings (limit 288); migration `20261202120000_product_current_price` applies cleanly, no drift.

**Not tested:** a real storefront receiving the call (FE 2 adds the route), the timers across a real 6-hour wait
(the next-boundary logic and catch-up are tested; the timer itself is a plain `setTimeout`), Neon.

---

## 11. BE 3a: quantity deals and spend and save (2026-12-02)

| File | What it covers |
|---|---|
| `tests/unit/basket-pricing.test.ts` | 29 table tests of the pure engine (below). |
| `tests/integration/basket-deals-api.db.test.ts` | 37 tests on the real admin router and a real database: access, validation, create/edit/switch/archive/copy, previews, the "is it live" rules, boundaries, switches off. |
| `tests/unit/route-access.test.ts` | The 16 new admin routes are listed with their access level. |

### Engine (unit)

| Case | Expected |
|---|---|
| Below the minimum | price unchanged, line stays full price |
| At the minimum, 999 at 10% | 899 (rounded down), line total 2,697, deal type QUANTITY, name and end carried |
| `SAME_PRODUCT`, two options of one product | units counted together, both lines discounted |
| `SAME_PRODUCT`, two different products | not mixed; neither reaches the minimum |
| `MIXED_GROUP`, two targeted products | counted together; untargeted items ignored |
| Category and brand targets | both match |
| Tiers 3 → 10%, 6 → 20% | 5 units 900, 6 units 800 |
| Fixed-amount tier | per unit; a result of zero or less is skipped (price stays) |
| Two deals | each unit takes the lowest price; the deal name is the winner's |
| Units made cheaper by a sale still count | sale 5% + 3 units: the 10% tier (900) beats the sale (950) |
| Cheaper sale / exact tie | the sale stays the winner |
| Spec §5.3 example: notebook 200, 10% brand sale and Rs. 30 category sale | 170; with a 6-unit 20% deal: 170 at 5 units, **160** at 6 |
| Item an unreached deal targets | still full price |
| Hint | names the nearest tier that lowers the price, with units to add and the price at that tier; none at the top tier, none when a sale is already as cheap, none for untargeted items; units counted across options |
| Spend and save | nothing below the minimum, the minimum itself counts; percentage rounded down and capped; never below zero; out-of-range percentage saves nothing |
| Several spend deals | biggest saving wins; tie → higher minimum → earlier id |
| Spend hint | nearest unreached deal that beats the current saving; none when nothing better is ahead; none for a deal that saves no more |
| Full-price total | counts only lines no sale or quantity price lowered; Rs. 3,200 of pens earns Rs. 200 (spec example) |

### Admin API and live rules (database)

| Id | Case | Expected |
|---|---|---|
| QA1–2 | No token / customer token, list and every write | 401 / 403 |
| QV | Minimum below 2, fraction, percentage above 90, zero value | 422 |
| QV | No tiers, 11 tiers, repeated minimum, smaller discount at a higher tier of the same type | 422 (message mentions "smaller discount") |
| QV | Higher tier of a different type | accepted |
| QV | No targets, bad scope, blank name, end before start | 422 |
| QV | Unknown campaign; window outside the campaign (before, after) | 400; inside → 201 and linked |
| QC1 | Create with tiers out of order, category target | 201; tiers sorted; reach counted |
| QC2 | List, read one, unknown id | 200 / 200 / 404 |
| QC3 | Edit name, scope, tiers | applied; targets kept |
| QC4 | Edit end to before the stored start | 400 |
| QS1 | Switch off, on, bad body, unknown id | 200, 200, 422, 404 |
| QS2 | Archive; read it back; unknown id | `archivedAt` set and `isActive` false, row kept; 404 |
| QS3 | Copy (deal was in a campaign); copy without a name | off, no campaign, same tiers, new name; 422 |
| QP1 | Preview two products, two tiers | price at each tier (900/800 and 450/400); nothing saved |
| QP2 | Preview where no tier leaves a price above zero | product skipped (`zero_or_below`) and a warning |
| QP3 | Preview with the switch off and a cheaper live sale | `saleIsLower` true; both warnings |
| QP4 | Preview beside another live quantity deal | the other deal is listed |
| QL1 | Type switch off/on; deal off/on; archive | live only when every level is on |
| QL2 | Future, past, open-ended; exactly at the start; exactly at the end | not live, not live, live; live at the start; **not** live at the end |
| QL3 | Campaign off; campaign ended | deal not live in either case |
| QL4 | Category target with a subcategory | subcategory included; tiers sorted |
| QL5 | Stored tiers malformed (minimum 1) | deal skipped, never priced |
| SV | Zero minimum, zero value, percentage 95 or 0.5 | 422 |
| SV | Maximum on a fixed amount; zero maximum | 422 (message mentions "maximum") |
| SV | Bad type, blank name, end before start | 422; window outside campaign 400 |
| SC1 | Create a capped percentage deal; read; list; unknown id | 201 with the values; 404 |
| SC2 | Edit value and minimum; change to fixed while the cap remains; clear the cap; percentage 100 | applied; 400; applied; 400 |
| SS1 | Switch; copy; archive; unknown ids | off; copy off and outside campaign; archived; 404 |
| SP1 | Preview 10% capped at 150, minimum 1,000 | savings 100, 150, 150 at 1×, 2×, 5× |
| SP2 | Preview beside a bigger live deal | `bestOtherSaving` 400, `wins` false, overlap listed, warning |
| SP3 | Preview with the switch off and a fixed saving above the minimum | both warnings |
| SL1 | Type switch, deal switch, window, campaign, archive | live only when every level is on |
| SL2 | Decimal percentage, cap and minimum | read back as numbers |
| B1 | A quantity deal and a spend deal 40–50 days out | `findNextBoundary` returns their start |
| X1 | Both type switches off, deals on | nothing live |

### Results (2026-12-02, local Docker database)

- `npm test -- --runInBand`: **99 suites, 1,863 tests pass**.
- `format:check`, `typecheck`, `build` clean; `lint:ci` 0 errors, 287 warnings (limit 288, none in the new files).
- **Test isolation (fixed 2026-12-02):** the six deal suites (`deal-boundary`, `campaign-sale`, `campaign-sale-api`,
  `basket-deals-api`, `basket-quote`, `basket-integrations`) all flip the same global feature switches and read the next
  boundary across whole tables, so run in parallel they trampled each other (the three `deal-boundary` failures noted
  earlier were only the first symptom). They now take turns through a Postgres advisory lock on a separate connection
  (`tests/helpers/shared-deal-state-lock.ts`, released with the connection even if a suite crashes), switch their own
  deals and campaigns off after each test, and `campaign-sale.db` no longer relies on a sale left by the previous test.
  Six suites in parallel, three runs in a row, and the whole suite with default workers and with `--runInBand` all pass.
  A deal suite can in theory overlap an unrelated order suite for the few seconds one of its own spend deals is live;
  none has failed from it.

**Not tested:** shoppers never see these deals yet (quote, order, cart and promo rules are BE 3b); the public
product tiers and hints are 3b.

---

## 12. BE 3b: quote, order, cart, saved checkout, manual orders (2026-12-02)

| File | What it covers |
|---|---|
| `tests/integration/basket-quote.db.test.ts` | 30 tests: the quote, the promo rules, the order matching the quote, limits and access, everything off. |
| `tests/integration/basket-integrations.db.test.ts` | 23 tests: account cart (and the order made from it), wishlist, saved-checkout resume, manual orders, public reads. |
| `tests/unit/route-access.test.ts` | `POST /orders/quote`, `POST /admin/orders/quote`, `GET /spend-deals` are classified (public, staff, public). |
| older suites | Re-run unchanged and green: order placement, guest order, gift wrap, idempotency, cancel/restock, manual orders, campaign and sale API. |

### Quote (`basket-quote.db`)

| Id | Case | Expected |
|---|---|---|
| QT1 | Plain cart, delivery below the Rs. 3,000 free line | line at regular price; subtotal 2,000; delivery 200; total 2,200 |
| QT2 | Empty cart; no delivery method sent | zeros; `shipping` null |
| QT3 | Quantity deal at 2 and 3 units | 2: price 1,000 and a hint (1 more for 900); 3: price 900, total 2,700, savings 300, next hint at 6 |
| QT4 | The same option on two lines | units counted together (3 → 540 each) |
| QT5 | Spend and save below and at the minimum | below: hint (Rs. 1,000 to go, saves 200); at: saves 200, delivery free (3,000 ≥ 3,000 before the saving), total 2,800 |
| QT6 | Sale items and pens | only full-price pens count toward spend and save |
| QT7 | Sale 5% and a quantity deal on one item | lowest price wins, from the regular price (900, QUANTITY) |
| QT8 | Missing product, unchosen option, bad option, hidden product, plus one good line | good line priced; the others in `unavailable` with the right reason and index |
| QT9 | 500 units against 100 in stock | priced, `inStock` false |
| QT10 | Bad delivery method; kits not empty; quantity 0, 1,001, 1.5; 51 lines; no body; `kits: []` | 400; 400; 422; 422; 422; 422; 422; 200 |
| PR1 | Code saves more (400) than spend and save (200) | code applied; spend not; total 3,600 |
| PR2 | Code saves less (120) | `beaten` with `wouldSave` 120 and "not used"; spend and save applied; total 3,800 |
| PR3 | Tie (Rs. 30 each) | spend and save wins |
| PR4 | Every item on sale | `invalid`, "does not apply to sale items" |
| PR5 | Minimum Rs. 3,000 with Rs. 3,200 of sale items and Rs. 1,000 of pens; then Rs. 3,000 of pens | first: invalid, mentions the minimum and "not on sale"; then applied, 10% of the pens only (300) |
| PR6 | Unknown code | `invalid`, "Invalid promo code"; the quote still succeeds |
| PR7 | A quote with a valid code | usage count stays 0 |

### Order matches the quote (`basket-quote.db`)

| Id | Case | Expected |
|---|---|---|
| OP1 | Quantity-deal order with `expectedTotal` from the quote | total and subtotal equal the quote; line has unit 900, total 2,700, regular 1,000, `QUANTITY`, deal name; `autoDiscountAmount` 300 |
| OP2 | Spend-and-save order | `discountAmount` 200, `spendDealName` set, no promo, total 3,800 = quote |
| OP3 | Code that loses | order goes through; `promoCodeId` null; spend saving stored; code usage 0 |
| OP4 | Code that wins | `promoCodeId` set, `spendDealName` null, discount 400, usage 1 |
| OP5 | `expectedTotal` the shopper would have seen had the code applied (3,880) | "Price mismatch" |
| OP6 | Code on sale-only goods | refused, "sale items" |
| OP7 | Unknown code | refused, "invalid promo code" (unchanged) |
| OP8 | Mixed basket: sale, quantity deal, spend and save, option line, code | order total = quote total; line totals add up to the subtotal |
| OP9 | Deal switched off after the quote | stale total refused; a fresh order is charged the regular price (3,000) |
| LM1 | 14 quotes with a valid code; 12 with wrong codes; then a quote with no code | all 200; first 10 wrong codes 200, 11th and 12th 429; no-code quote still 200 |
| LM2 | Signed-in customer | 200 |
| LM3 | Staff quote on a hidden product; no token; customer token | public quote leaves it out; 401; 403; staff prices it (300 × 2) |
| X1 | Every switch off, with a sale, quantity deal and spend deal on file; code 3% | plain prices; no spend; the code works on the whole Rs. 6,800 (204) as before; stored order has no deal fields |

### Cart, wishlist, saved checkout, manual orders, public reads (`basket-integrations.db`)

| Id | Case | Expected |
|---|---|---|
| CT1 | Cart with a quantity deal at 2 then 3 units | 2: hint; 3: `effectivePrice` 900, regular 1,000, total 2,700, `itemSavings` 300 |
| CT2 | Cart line on sale | 750, regular 1,000, deal name and end date |
| CT3 | Spend and save in the cart summary | below: hint; at the minimum: `applied` saving 200 |
| CT4 | Option line with a quantity deal | the option's own price (600 → 540) |
| CT5 | Order made from the account cart | subtotal equals the cart's; quantity line stored; `autoDiscountAmount` 300 |
| WL1 | Wishlist with a sale and a quantity deal | sale price and end date; quantity deal not shown |
| WL2 | Nothing on sale | `salePrice` null |
| DR1 | Resume: quantity deal | repriced to 900; delivery 200 under the free line; total 2,900 |
| DR2 | Resume: spend and save | discount 200, free delivery, total 2,800, deal named |
| DR3 | Saved code that loses; saved code on sale items | `promo` change "not used"; `promo` change "sale items"; discount 0 |
| DR4 | Winning saved code and a vanished product | discount 400, no spend name; `unavailable` change; one line left |
| MO1 | Manual order, moderator, quantity deal | 900 per unit, regular 1,000, `QUANTITY`; `autoDiscountAmount` 300; no `listUnitPrice` |
| MO2 | Manual order reaching spend and save | `discountAmount` 200, `spendDealName`, reason "Spend and save: …", total 3,800 |
| MO3 | Admin enters a bigger discount (500) | 500 stored, spend not applied, staff reason kept |
| MO4 | Smaller manual discount (50); a tie (200) | spend and save wins both; tie reason replaced |
| MO5 | Admin hand-prices a line | price kept (950), no deal, `listUnitPrice` 1,000; spend counts only the other line |
| MO6 | Staff quote total vs manual order | equal |
| MO7 | Every switch off | catalogue prices, no discount, no deal fields |
| PD1 | Product page of a product with options | tiers with `unitPrice` (720, 640) and `variantUnitPrices` (540, 480) |
| PD2 | Other product; deal off; type switch off | `quantityDeals` `[]` each time |
| PD3 | Public spend terms | smallest minimum first; only the seven public fields; `[]` with the switch off |
| PD4 | Deal switched off | gone from the public terms |
| X1 | Every switch off | cart line plain, `itemSavings` 0, spend `{ applied: null, hint: null }` |

### Results (2026-12-02, local Docker database)

- `npm test -- --runInBand`: **101 suites, 1,922 tests pass**.
- `format:check`, `typecheck`, `build` clean; `lint:ci` 0 errors, 287 warnings (limit 288; none in new files).
- Migration `20261202180000_order_spend_deal_name` applies cleanly.
- **A test that would have passed by accident was caught and fixed while writing this:** the manual-order helper parsed the
  recalculated total from the 409 message with a pattern that kept a trailing full stop, so `expectedTotal` was `NaN`, which
  the order's own total check lets through. The helper now asserts the total is a real number.

**Not tested:** kits (BE 4); the storefront reading any of this (FE 4); real Neon; the order e-mails and screens showing
`spendDealName` or `dealType: QUANTITY` (the data is on the order, the templates are unchanged); parallel orders racing
for a deal (stock is unaffected: deals change prices, not stock).


## 13. BE 4a: kits, admin API and public reads (2026-12-02)

| File | What it covers |
|---|---|
| `tests/unit/kit-pricing.test.ts` | 11 tests: the price split adds up to the paisa (2,000 pseudo-random cases, the top of the price range, equal split for zero prices, no negative share) and a kit's stock is its tightest part. |
| `tests/integration/kits-api.db.test.ts` | 39 tests (below). |
| `tests/unit/route-access.test.ts` | `GET /kits`, `GET /kits/slug/:slug` public; eight `/admin/kits…` routes admin only. |

| Id | Case | Expected |
|---|---|---|
| KA1 | No token / customer on reads and writes | 401 / 403 |
| KV1 | Missing name, bad slug, price 0 or negative, end before start | 422 |
| KV2 | No parts, 21 parts, repeated product, quantity 0 / 1.5 / 101 | 422 |
| KV3 | Part both fixed and chosen | 422 "not both" |
| KV4 | http / javascript / data / non-URL images, six images; two https | 422; accepted |
| KR1 | Unknown product | 400 not found |
| KR2 | Option on a product with none, or "chosen" on one | 400 |
| KR3 | Product with options neither fixed nor chosen | 400 "has options" |
| KR4 | Option of another product; switched-off option | 400 |
| KR5 | "Chosen" with no active option | 400 |
| KR6 | Unknown campaign; window outside the campaign; inside; none | 400; 400; 201; 201 |
| KC1 | Create with plain, chosen and fixed parts | 201, parts with price, stock, cheapest option, `optionsDiffer` |
| KC2 | List, read, unknown id | listed; read; 404 |
| KC3 | Edit fields and replace parts | kept what was not sent; parts replaced |
| KC4 | Edit with bad parts or dates | 400 / 422; nothing changed |
| KC5 | Slug in use on create, edit, copy; own slug | 409; 200 |
| KS1 | Switch off/on; bad body; unknown id | works; 422; 404 |
| KS2 | Archive | off + archived, still readable; 404 unknown |
| KS3 | Copy | off, no campaign, parts and images kept, 422 without slug |
| KF1 | Stock across three parts | the tightest part in whole kits |
| KF2 | Out of stock; hidden product | unavailable, warnings |
| KF3 | Saving | parts − price, only above 0, warning otherwise |
| KF4 | A live sale on a part | lowers the best price and the saving |
| KF5 | Options at different prices / at one price | warned / not |
| KP1 | Preview | figures, nothing saved |
| KP2 | Preview with bad parts | 200 with the problem as a warning |
| KP3 | Preview with switch off and no saving | both warnings |
| KL1 | Type switch, own switch, archive | each makes it not live |
| KL2 | No window; future; past; one end open; the exact start and end instants | live; no; no; live; start live / end not |
| KL3 | Campaign off, on, ended | follows the campaign |
| KU1 | Public list and by slug | parts and the options to choose from |
| KU2 | Images | own images, else the parts' first images |
| KU3 | Option short of this kit's quantity | marked not in stock |
| KU4 | Fields exposed | exactly the public set (now including `campaignSlug`); no `stockQuantity` |
| KU4b | Kit inside a campaign, kit outside any | `campaignSlug` is the campaign's address; `null` for the other; by-slug read agrees (FE 5c) |
| KU5 | Off, outside window, unknown | hidden / 404 |
| KU6 | Kits switch off | empty list, 404 |
| KU7 | Only Kits on | campaign page public; off → 404 |
| B1 | Kit start and end | are boundaries |
| X1 | Kits switch off | nothing live |

## 14. BE 4b: kits in baskets and orders (2026-12-02)

| File | What it covers |
|---|---|
| `tests/unit/kit-email.test.ts` | 4 tests: parts collapse to one line at the first part's position, separate kits stay separate, paisa-exact sum, no kits → same array. |
| `tests/integration/kits-orders.db.test.ts` | 37 tests (below). |
| `tests/integration/basket-quote.db.test.ts` | QT10 updated: a malformed kit entry is 422 (was a refusal of all kits). |
| `tests/unit/route-access.test.ts` | the three `/cart/kits` routes (customer). |

| Id | Case | Expected |
|---|---|---|
| QK1 | Kit × 2 with a choice | line 2,400; parts, option chosen, regular 2,600, saving 200; subtotal 2,400, delivery 200 |
| QK2 | Two choices | same price, different saving |
| QK3 | Choice missing | reported (`OPTION_REQUIRED`), left out of totals, still 200 |
| QK4 | Option of another product | `OPTION_UNAVAILABLE`, unpriced |
| QK5 | Short stock | `OUT_OF_STOCK`, still priced |
| QK6 | Kit off / unknown / Kits switch off | `KIT_UNAVAILABLE`, unpriced |
| QK7 | Sale, quantity deal and spend and save all on | kit price unchanged, no discount; loose items still get their deals; kit units do not count toward a tier |
| QK8 | Promo code | kit only → invalid; with a full-price item → 10% of that item only |
| QK9 | Free-delivery line | the kit counts toward it |
| QK10 | Same kit, two choices | two lines |
| QK11 | 11 per line, 1.5, empty id, 21 lines, bad choices | 422 |
| OK1 | Guest kit order × 2 | parts as lines in one group, price split 1,846.15 + 553.85 = 2,400, stock taken per part |
| OK2 | Kit + loose item + code | code on the loose item only; group lines separate from the loose line |
| OK3 | Choice missing / kit off / short stock | order refused, no order, stock unchanged |
| OK4 | Stale vs right `expectedTotal` | refused / accepted |
| OK5 | Cancel | every part back in stock |
| OK6 | Neither items nor kits | refused |
| SK1 | Three, then two orders racing for the last kit | exactly as many succeed as there is stock; nothing negative |
| SK2 | An order that fails after a part was taken | everything rolled back |
| CK1 | Add a kit to the cart | line with parts and choices; totals and count include it |
| CK2 | Same kit and choices; another choice | quantity adds up; second line |
| CK3 | No choice | 400 |
| CK4 | 10 per line | 400 past it; 422 for 11 at once |
| CK5 | Stock on add and on change | 400; lowering works |
| CK6 | Remove; another customer's line; unknown | 200; 404; 404 |
| CK7 | Clear cart; no token | kits cleared; 401 |
| CK8 | Kit goes off sale | still listed with the reason, out of the total, removable |
| CK9 | Order from the cart | takes kits, cart emptied, total as the cart showed, stock down |
| CK10 | Kit gone at checkout | 400, cart kept |
| CK11 | Cart with only kits | orders fine |
| DK1 | Save and resume a kits-only checkout | kits priced today; stored totals ignored |
| DK2 | Kit gone at resume | reported (`type: "kit"`), out of total |
| DK3 | Kit not on sale at save; neither items nor kits | 400; validation error |
| DK4 | Abandoned-checkout email items | kit as one line at its set price |
| MK1 | Manual order with a kit (moderator) | parts as lines at kit price; delivery added; stock down |
| MK2 | Kit + item with spend and save | kit alone: none; with a Rs. 1,000 item: applies on the item only |
| MK3 | Kit gone / short stock | 400 |

### Results (2026-12-02, local Docker database)

- Whole suite, default parallel workers: **105 suites, 2,059 tests pass** (4a: 50 new, 4b: 41 new).
- `format:check`, `typecheck`, `build` clean; `lint:ci` 0 errors, 287 warnings (limit 288, none in new files).
- Both new migrations apply cleanly (`prisma migrate deploy`, no drift).
- Lint caught two small things in new code; fixed (an unneeded assertion, an unused value).

**Not tested:** the storefront reading kits (FE 5); real Neon; the HTML of the emails (the grouping helper is unit-tested and
its callers by type; the mail provider is off in tests); parts of one product shared by two kits in one order beyond the
atomic stock check (covered by SK1 with a shared part).


## 15. FE 3 support: campaign page reads and hero upload (2026-12-02)

Files: `tests/integration/campaign-sale-api.db.test.ts` (new block CP1–CP8), `tests/integration/campaign-hero-upload.db.test.ts` (H1–H4, Cloudinary replaced by a fake), `tests/unit/route-access.test.ts` (the three new routes' access levels), `tests/unit/internal-signature.test.ts` (the two new public reads signed as a service).

| # | Case | Expected |
|---|---|---|
| CP1 | Slug list with a live, an ended, a future, a switched-off and an archived campaign | live and ended only, with their status |
| CP2 | All deal switches off | empty slug list |
| CP3 | By slug: ended, live, future | ended → 200 `status: "ended"`; live → `"live"`; future → 404 |
| CP4 | Ended campaign marked for the homepage | not in `GET /campaigns` |
| CP5 | Products of a campaign with a category sale, plus an unrelated sale elsewhere | category product, subcategory product and product with options; not the other sale's product; prices `1000 → 800` |
| CP6 | Product and brand targets | exactly those two products |
| CP7 | Ended campaign, campaign with no sale, unknown slug | empty 200, empty 200, 404 |
| CP8 | `limit=2` paging; `limit=9999` | 2 + 1 products, no repeats, `totalPages 2`; limit capped at 48 |
| H1 | Admin uploads a PNG | 201, Cloudinary address, folder `campaigns`, no AI analysis, 2400 px |
| H2 | No file | 400, no upload |
| H3 | A text file | 400, no upload |
| H4 | Shopper, signed-out visitor | 403, 401, no upload |

Results (2026-12-02, local Docker database): `campaign-sale-api.db` 68/68, `campaign-hero-upload.db` 4/4, `route-access` 678/678; whole backend suite 106 suites, all green; lint 287 warnings (cap 288); typecheck and format clean.

Results (2026-12-03, FE 5c): `kits-api.db` 40/40 (KU4b new); whole backend suite 107 suites / 2,092 tests green (run after the local test data was removed: two campaign suites assert there are no campaigns, so leftover QA campaigns in the local database make them fail); lint 288 (cap 288); typecheck clean.
