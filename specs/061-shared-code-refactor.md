# 061 — Shared code instead of repeated code (backend)

**Status:** backend steps B1–B7 built 2026-12-06 (planned 2026-12-03), not released; decisions in §6, B1b findings in §10, D1–D9 outcomes in §9 (D7 an open follow-up, §11), state in [061-Progress.md](./061-Progress.md). Storefront half: `ibd-frontend/specs/058-shared-code-refactor.md`.
The email templates, the largest repetition, have their own plan: [062-email-sending-rework.md](./062-email-sending-rework.md).

## 1. Why

The audit in spec 060 §10 found **3,056 of 24,453 meaningful lines (12.5 %) in repeated blocks** in `src`. Repeated code
is where bugs hide: a fix lands in one copy and not the other. Two real cases from this project:

- `order.service.ts` keeps private copies of `ORDER_CREATE_INCLUDE`, `shapeCreatedOrder` and three more constants and
  helpers, although `order-shared.ts` exports the same ones (manual orders use the shared ones), and it repeats four
  checkout steps inline. A field added to one order shape and not
  the other gives web orders and manual orders different answers.
- The category-expansion filter exists in `product.service.ts`, `product.service.optimized.ts` and `product-filters.ts`,
  with a comment asking people to keep them "consistent" by hand.

## 2. Rules for every step

- **No behaviour change.** Each step is a pure move: the same inputs give the same outputs. API answers stay
  byte-for-byte the same (checked with the spec 059 contract check against the 39 recorded answers).
- One step = one commit, with the full suite, typecheck, lint and build green before the next step.
- A test is written **before** the move when the code being merged has none, so the test pins today's behaviour.
- Nothing is deleted on the guess that it is unused: each removal names the search that proved it.

## 3. Steps (most value first)

| # | Repeated code | Plan | Size | Risk |
|---|---|---|---|---|
| B1 | `order.service.ts` (web orders) against `order-shared.ts` (already used by manual orders). Exact private copies: `ORDER_OPTION_ADVICE`, `parseAddress`, `ORDER_CREATE_USER_SELECT`, `ORDER_CREATE_INCLUDE`, `shapeCreatedOrder` (lines 81–158). Inline near-copies of the shared steps: item preparation (lines ~261–301 and ~392–410 ↔ `prepareCatalogueItems`), shipping cost (~516–541 ↔ `resolveShippingCost`), order insert and stock decrement (~673–745 ↔ `insertOrder`, `decrementOrderStock`) | Two parts. **B1a:** import the five exact copies, delete them (no logic moves). **B1b:** replace each inline step with the shared function, one step per commit, after a test pins today's web-order answer for that step (prices, gift wrap, deals, delivery fee, stock, idempotent replay) | about 60 lines (B1a), about 200 lines (B1b) | B1a low. **B1b medium**: the web checkout is the most important path in the shop; the oversell race test, the idempotency tests and a browser checkout run after every commit |
| B2 | Product listing and detail in two services: `product.service.ts` (`getProducts`, `getProductBySlug`, about 270 lines) and `product.service.optimized.ts` (`getProductsOptimized`, `getProductBySlugOptimized`). The routes and the campaign page use only the optimized ones; a search of `src` finds no caller of the other two | Delete the two unused functions; move the optimized ones into `product.service.ts` (or rename the file `product-listing.service.ts`); the category expansion lives only in `product-filters.ts` | about 300 lines | Low (unused code), medium (file move touches imports and test mocks) |
| B3 | Session start: `auth.service.ts` (password login) and `google-auth.service.ts` (Google) both build the `AuthUser`, call `generateTokenPair`, hash the refresh token and create the 7-day session | One `startSession(user, meta)` in `auth.service.ts`, used by both. Pins the session rules (spec 053 §3) in one place | about 30 lines | Medium: security code; covered by `token-revocation.db` and the Google tests |
| B4 | Order and draft-order validators: `createOrderSchema` (`order.validator.ts`) and `createDraftOrderSchema` (`payment.validator.ts`) repeat the address and guest fields, **but not the same rules**: the order schema requires a Pakistani phone number (normalised to `+92…`), the draft-order schema accepts any non-empty text | Shared Zod pieces in `validators/shared/order-fields.ts` (address, line item, guest contact). Sharing the address means choosing one phone rule: **owner decision** (question 3) | about 50 lines | Low once the rule is chosen; the validator tests cover both |
| B5 | `shippingMethod.validator.ts`: create and update schemas repeat every field | `updateSchema = createSchema.partial()` plus the update-only rules | about 25 lines | Low |
| B6 | `admin.service.ts`, `campaign.service.ts`, `cart.service.ts`: repeated `include`/`select` blocks and paging code inside each file | Name each repeated block once at the top of its file (`const …_SELECT`); one `paginate(query)` helper in `utils/pagination.ts` if three or more services share it | about 150 lines | Low |
| B7 | Sale targets type `{ products?, categories?, brands? }` written out 9 times (`pricing.service.ts` once, `sale.service.ts` eight times) | One exported `SaleTargets` type, used everywhere | about 30 lines | Very low (types only) |

Not planned: `xpay.service.ts` and `ops-digest.job.ts` repeat small blocks inside themselves for clarity of each payment
case; merging them would make the payment code harder to read.

## 4. Order and effort

B1a → B2 → B4 → B5 → B3 → B6 → B7 → B1b (last, the riskiest). About 2 to 3 days in total, done in short sessions, each ending green. The email
templates (spec 062) can run in parallel: they touch different files.

## 5. How each step is checked

- Full backend suite, typecheck, lint (no new warnings), build.
- Contract check (spec 059 §3): the 39 recorded API answers, unchanged.
- B1 and B2: a local guest order, a manual order and the product list / product page in the browser at 375 px.
- B3: a password login and a refresh on the local stack; the Google flow by its unit tests (a real Google sign-in
  needs production, spec 060 §6).

## 6. Owner decisions (2026-12-06)

1. **Start now**, before the droplet move. The work stays on `refactor/shared-code`; nothing is released until the owner says so.
2. **B2: delete** the unused product code if it is not needed. Proof of "not needed" is recorded with the step.
3. **B4: the Pakistani phone rule for orders and drafts.** Correction to §3: drafts are not sent by staff. They are the
   customer's checkout, saved automatically from the payment step, where the storefront form already enforces this rule
   (`lib/validators/checkout.ts`). The one change in API behaviour in this spec: a draft request with another phone text,
   sent without the storefront form, is now rejected.

## 7. The contract check (2026-12-06)

The 39 recorded answers of spec 059 were not committed. Before B1a, answers were recorded from the API built from
`main` on the local database: product lists with every filter and sort, all 43 product pages, categories, brands,
campaigns, sales, kits, shipping, and admin orders, sales, users and campaigns (151 answers). Before B6 a second set of
21 was added: cart, dashboard, low stock, reports, reviews, promo codes, category pages, own and all orders and the
payment queues. Request references and moving timestamps are removed.

**Correction.** The comparisons run after B1a, B2, B4, B5, B3 and B7 did not test those steps. The helper recorded the
wrong process id, so the first server stayed alive, kept the port and answered every later recording with the code of
`main`. The helper now refuses a busy port, checks that the process it started holds it, and the gate requires the
server's own log to show the requests. With that fixed:

- the code after B7 (so B1a, B2, B4, B5, B3 and B7 together) gave the 151 answers of `main` unchanged;
- B6 passed with all 172 answers unchanged.

The tests, typecheck, lint and build of every earlier gate were not affected.

**Found while recording:** the sales and customer reports refused a plain start date. Fixed, §8.

## 8. Added 2026-12-06: the sales and customer reports take dates (owner)

**Fault (on `main`).** `GET /admin/reports?type=sales|customers` with `startDate=2025-01-01` answered 400 "Invalid data
provided". `validate()` checks a query but leaves it as text, so Prisma received the text instead of a date. A full date
and time worked. No storefront page calls these two reports.

**Fix.** The controller parses the query with `reportsQuerySchema` (as the order, payment and review controllers do).
In that schema:

- a plain day means that **whole Karachi day**, the days the dashboard counts in (spec 048): `startDate` is 00:00 and
  `endDate` 23:59:59.999, UTC+5. Converting the text alone would have dropped every order of the end day;
- a date with a time is taken as written;
- an impossible day (`2025-02-30`, which JavaScript would turn into 2 March) answers 422 "Invalid date".

A report asked for without `period` now answers `"period": "monthly"`, the schema's default; before, the field was
missing. This is not part of the refactor and can be released or cherry-picked on its own (its own commit).

## 9. Found during this spec: what was decided and done (2026-12-06)

The owner said "do all, one by one". Each fix is its own commit on `refactor/shared-code` (so it can be cherry-picked), with its own tests, and the full gate after it. D7 is the only open item: it touches the storefront, so the owner decides first.

| # | What | Evidence | Outcome |
|---|---|---|---|
| D1 | `GET /admin/dashboard/stats` with `startDate` answered 400, the same cause as §8 | Local API | **Fixed, not deleted.** `backend/PRD.md` lists the endpoint and `role-permissions.http` covers it. The controller parses the query with the schema; both dates use the shared rule `validators/shared/report-date.ts` (also used by §8). The storefront action (`getDashboardStats`) still has no page that calls it |
| D2 | `GET /admin/users?isActive=true\|false` answered 400, the same cause | Local API | **Fixed.** `z.enum(["true","false"])` turned into a boolean (not `z.coerce.boolean()`, which reads `"false"` as true); parsed in the controller; any other value answers 422 |
| D3 | **Two sign-ins to one account within the same second answered 409** | Reproduced on `main`: the refresh token held only user and whole seconds, `sessions.refresh_token_hash` is unique | **Fixed.** A random `jti` (`jwtid`) in the refresh token, `config/jwt.ts`. Tokens issued before have none and still verify (nothing reads it back). Refresh does **not** rotate the refresh token (only the access token is renewed), so a refresh cannot hit the same collision. Tests: unit (two tokens differ, old token verifies) and database (two concurrent `login()` calls give two sessions; it fails without the fix) |
| D4 | Report periods without dates started at the **server's** midnight (UTC in production: a Karachi day began at 05:00) | Read in `admin.service.ts` | **Fixed.** `utils/karachi-time.ts` (`startOfKarachiDay/Month/Year`, `reportPeriodStart`) replaces three copies of the same switch in the dashboard stats, sales report and customer report, and the "today" filter of the pending bank-transfer list in `payment.service.ts`. `weekly` stays the last 7 × 24 hours. **The numbers of the daily, monthly and yearly periods change** (orders between 00:00 and 05:00 Karachi time now count in their own day): mention it in the release note. The full suite was run under `TZ=UTC`, the production zone; the machine itself is on Karachi time, where the old code was correct |
| D5 | `GET /admin/orders?endDate=2025-01-31` stopped at 00:00 UTC, so the end day was left out | Read, no admin page sends it | **Fixed.** `orderQuerySchema` uses the same `reportDate` rule: a plain day is a whole Karachi day. Dates with a time are unchanged. The signed-in customer's own order list shares this schema; its screen sends no dates |
| D6 | `getTopSellerIdsOptimized` and `clearProductCache` in `product-listing.service.ts` had no caller | Search of `src`, `tests`, `scripts` and the storefront: only `OPTIMIZATION_GUIDE.md` named `clearProductCache` | **Deleted** (37 lines) with the `TOP_SELLERS` TTL only they used. `OPTIMIZATION_GUIDE.md` now names `invalidateProductCache`, the function the services really call. `cacheKeys.topSellers` stays: `invalidateProductCache` still clears that key |
| D7 | The `inStock` flag and the stock count can disagree. On the local product `hot-glue-gun` (flag off, 92 in stock) the page shows an "Out of Stock" badge next to "In Stock", the buttons look only at the count, and a manual order accepted it | Browser, 375 px. The order and cart services do not read the flag; a restored saved checkout does (`draft-order.service.ts`). A web order of such a product was not tried. Local data; production not looked at | **Open follow-up (deferred 2026-12-07).** A fix was built, tested and withdrawn by the owner after a second opinion; the code is not on any branch. What was learned and the recommended way to do it later are in §11. Production is unchanged: the flag and the count can still disagree |
| D8 | Admin payment lists sent `pagination` as `page, limit, total`, other lists as `total, page, limit` | `payment.service.ts` | **Done.** Both lists use `generatePaginationMeta`; only the key order changes |
| D9 | `db-stall-timeouts` "answers 503 within its bound" failed in full runs (5,743 ms against 4,500; failed again the same day) | Passed alone | **Fixed.** The upper bound is now the bound + 5 s (the test's point is "long before the 20 s query limit"), time is read with `performance.now()` (this machine's clock steps, spec notes), and the test's own limit is 15 s |

Noticed, not changed: `GET /admin/users?sortBy=` goes to Prisma as any field name, including `password`. Admin only, no secret is returned, but the order of the stored hashes can be read. A short list of allowed fields would close it.

## 10. B1b: what the shared order functions really were (2026-12-06)

§3 planned to "replace each inline step with the shared function". Two of those functions had **no caller** and had
fallen behind the web checkout, so replacing would have lost data:

| Function | State found | What was done |
|---|---|---|
| `resolveShippingCost`, `calculateOrderTotals`, `createOrderDisplayNumber`, `linkIdempotencyClaim`, `decrementOrderStock` | used by manual orders (and the quote), same as the web code | the web checkout calls them |
| `insertOrder` | no caller; stored no deals, spend-and-save name or kit fields | replaced by what `insertManualOrder` did, under the name `insertOrder`; staff fields are optional and a web order leaves `source` to its default |
| `prepareCatalogueItems` | no caller; priced at catalogue price, no brand or category for deals | rewritten as the guest checkout's line check, returning lines still to be priced |
| (no shared piece) | guest, cart and manual loops each built the same line by hand | `checkedLine` builds it; each keeps its own checks and messages, which differ on purpose (staff may sell hidden products; a cart drops a wrap choice that is no longer allowed, a guest request for it is refused) |

`web-order-pins.db.test.ts` (30 cases, 29 snapshots) was recorded on the code before any of these moves.

## 11. D7 (the in-stock flag against the stock count): open follow-up, 2026-12-07

**Status:** not done. Nothing about D7 is on `refactor/shared-code` or `main`; the flag and the count behave as before. The owner asked for the attempt below to be removed and D7 kept here for later.

**What the owner wanted (2026-12-07).** One rule: the `inStock` flag is the only truth for "in stock". Flag off means out of stock everywhere, the cart and checkout included. When the stock count reaches 0 the flag turns off by itself.

**What was built and removed.** A helper that keeps the flag in step with the stock (off at 0, back on when stock returns from 0), called after every stock write; a one-time SQL migration for products already at 0; then a flag check in the cart, guest and cart orders, staff manual orders, quotes, kits, the saved-checkout restore, the "in stock only" filter, the stock-check answer and the out-of-stock metric. It passed the full suite (137 suites, 2,429 tests). A second opinion (an Opus sub-agent reading the code) found the enforcement by code hooks too weak, so the owner reverted all of it: the step-1 commit was removed and step 2 discarded. The migration record was deleted from the two local databases (`ibd_local`, `ibd_test`); its data change was nil on `ibd_local`.

**Facts found, to reuse**

- A product with options has no stock of its own that counts: its real stock is the **sum of its active options**. The product-level `stockQuantity` of such products is not kept in step (local `osaka-tape`: 498 on the product, 93 + 98 + 75 in its options). Options have no flag.
- Stock is written in these places: order stock decrement (`order-shared.ts`, `decrementOrderStock`); restock on cancel and the abandoned-order sweep (`order-stock.service.ts`); admin product create and update; option create, update and delete; the bulk option routes (`bulk-operations.controller.ts`); the inventory log (`addInventoryLog`). No raw SQL, script or seed writes stock.
- `updateProductSchema.inStock` is `z.boolean().default(true)`: an update that does not mention the flag switches a hidden product **on**. It must become optional before any rule relies on the flag.
- The cart read (`CART_INCLUDE`) does not select `inStock`; the kit reads (`kit.service.ts`, `kit-basket.service.ts`) do not either.
- Tests that reset stock with a direct database write (`kits-orders.db`, `brand-products`, `product-stock-check`) would also have to reset the flag.
- The admin product form always sends both `inStock` and `stockQuantity`, from the values it loaded.

**Faults the second opinion found in the hook approach (all real, avoid in any redo)**

1. A race on products with options: two orders take the last unit of different options at once, each sums the other option as still in stock, and the flag stays on at 0. The product row must be locked before the sum.
2. The checks ran outside the transaction of the stock write (admin edits, options, bulk, inventory log): a crash between them leaves the flag wrong.
3. A stale admin form (opened before the product sold out) saves the old count back, and the "back on from 0" rule then switches the product on: the shop sells units that do not exist.
4. `addInventoryLog` writes its log row before the negative-stock check, can lose updates, and on products with options edits the product-level count that no longer counts.
5. Switching on a product whose options total 0 is silently undone.
6. Hooks never cover a direct database edit, which the owner makes.

**Recommended way, when this is taken up**

- **Postgres triggers, not code hooks.** A migration carries the `CREATE FUNCTION` / `CREATE TRIGGER`; `prisma migrate deploy` applies it in CI, production and the droplet. Triggers on `product_variants` (insert, delete, update of `stockQuantity` and `isActive`) and on `products` keep a stored `availableStock` and the availability value up to date, lock the product row first, and cover direct edits and future code. Tests must use migrations, not `db:push`, which skips triggers.
- **Split the two ideas.** `inStock` stays only as the staff's "sell this product" switch; the trigger maintains `isAvailable = inStock AND availableStock > 0`, with the partial index on it. The storefront reads the derived value (the API field name can stay `inStock`). Nothing then switches a product on by itself, which removes fault 3 and the auto-on guess. The admin form shows the switch and "Buyable stock: N". For customers the result is the owner's rule: out of stock whenever the switch is off or the stock is 0.
- A **reconcile check** (one query: stored value against computed, run hourly or at startup, with a metric and an admin "fix mismatches" action) as a safety net. It must never switch anything on.
- The admin form sends the stock only when it was edited, or the backend refuses a save whose expected stock is out of date.
- Rejected: Prisma client `$extends` hooks (miss nested writes and `updateMany` details) and a rule computed only at read time (a join or sum for every list of option products).
- **Ask the owner first:** should staff manual orders be blocked for a switched-off product? They may sell hidden (inactive) products today.
- Before any release: a read-only look at production for products that are switched off but still have stock, because they would stop being sellable.
