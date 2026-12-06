# 061 — Shared code instead of repeated code (backend)

**Status:** in progress since 2026-12-06 (planned 2026-12-03); decisions in §6, state in [061-Progress.md](./061-Progress.md). Storefront half: `ibd-frontend/specs/058-shared-code-refactor.md`.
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

**Found while recording (not changed):** `GET /admin/reports` with `type=sales` or `type=customers` and a `startDate`
such as `2025-01-01` answers 400 on `main`: the text reaches Prisma unconverted. No storefront page calls these two
reports.
