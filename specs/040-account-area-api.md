# Spec 040 — Account Area API (user profile, addresses, wishlist, draft recovery)

**Status**: P0 + P1 **implemented** (2026-09-19) · P2 (guest send-link) not started
**Branch**: `023-online-transfer-payment-api`
**Frontend counterpart**: [`040-account-area-ui.md`](../../ibd-frontend/specs/040-account-area-ui.md)
**Depends on**: 023 (draft orders & payments) · 024 (rate limiting) · 039 (frontend contract)
**Amends**: `023` §5 (draft order policy) · `023` §Security item 8 (rate limits)
**Created**: 2026-09-18

---

## 1. Overview

The account area currently lives in two dead surfaces:

- `src/routes/index.ts` — an unimported aggregator, and the **only** mount point for
  `userRoutes`. Because it never loads, `/api/v1/users/*` was never registered and the
  whole `user.routes.ts` file is unreachable (404).
- `app/actions/user.ts` (frontend) — zero importers, for the same reason.

This spec activates that feature and extends it:

1. **Mount `/users/*`** — profile read/update, password change (dormant) and the
   address-book CRUD go live with **zero code change** (all already implemented and
   validated).
2. **Draft recovery endpoints** — the abandoned-checkout loop currently works over
   email only; authenticated customers get an in-account "Continue your checkout"
   surface (frontend spec 040 §3).
3. **Server-side wishlist** — today the wishlist is client-only
   (`useCartStore.wishlist`) and is lost with the browser.
4. **Abandoned-cart email corrections** — three verified gaps break the "one email,
   only when they truly abandoned" requirement:
   - the draft is **never deleted when an order is placed** (the only
     `draftOrder.delete` in the codebase is the cleanup job), so a customer who
     *completes* checkout still receives the "you left items behind" email 6 hours
     later;
   - the job's 6h window is measured from `createdAt` (first save) instead of the
     last save, so a customer who resumed an old cart and left again hours later can
     be emailed on a stale clock;
   - every draft save nulled `lastAbandonedEmailAt`, so the 24h anti-spam window
     only held across *different* draft rows — a customer who returned, edited their
     cart and left again could be reminded a second time inside 24h.

**Non-goals**: avatar upload · billing-address picker · adopting a guest draft into an
account on login · deleting `PUT /users/password` (explicitly kept, dormant).

---

## 2. Route activation

`src/app.ts`:

```ts
app.use(`${apiPrefix}/users`, userRoutes);
```

Activated with **no change** — everything below is already implemented and validated:

| Method | Path | Handler | Status after mount |
|---|---|---|---|
| GET | `/users/profile` | `getUserProfile` | live |
| PUT | `/users/profile` | `updateUserProfile` | live |
| PUT | `/users/password` | `updatePassword` | **live but dormant** — frontend uses `/auth/change-password` |
| GET | `/users/addresses` | `getUserAddresses` | live |
| GET | `/users/addresses/:addressId` | `getAddressById` | live |
| POST | `/users/addresses` | `createAddress` | live |
| PUT | `/users/addresses/:addressId` | `updateAddress` | live |
| DELETE | `/users/addresses/:addressId` | `deleteAddress` | live |

`routes/index.ts` and `example.routes.ts` are deleted once the mount is in — the
aggregator becomes fully redundant, and the example router is generator scaffolding.

---

## 3. Draft recovery endpoints (new)

Files: `src/routes/user.routes.ts`, `src/controllers/user.controller.ts`,
`src/services/draft-order.service.ts`

### 3.1 `GET /users/me/draft` — active draft summary

**Auth**: `authenticate` · **Rate limit**: standard API limiter
**Purpose**: render the account-area "Continue your checkout" card.
**Hard rule: side-effect-free — never mints or rotates a token**, so the link in a
recovery email stays valid after the customer merely visits the account area.

**Response 200** (active draft):

```json
{ "success": true, "data": {
  "draftOrderId": "…", "itemCount": 3, "total": "4250.00",
  "paymentMethod": "BANK_TRANSFER", "expiresAt": "…", "updatedAt": "…",
  "items": [
    { "productId": "…", "variantId": null, "quantity": 2,
      "name": "Oxford Notebook A5", "slug": "oxford-notebook-a5",
      "image": "https://…", "unavailable": false }
  ]
}}
```

- `items` = the stored snapshot joined with the product's current `name`, `slug` and
  first image. Products that no longer exist or are inactive come back with
  `unavailable: true` (`name: null`) — the UI greys them rather than hiding them.
- `itemCount` is the raw snapshot count (may exceed `items.length`).
- The UI slices `items` to 3 thumbnails; the payload returns all of them.

**Response 200, `data: null`** — no active draft. Deliberately **not** `204`: the
frontend's `apiClient` throws `INVALID_RESPONSE` on an empty body, and the standard
envelope keeps the "no draft" case shaped like every other success.

### 3.2 `POST /users/me/draft/resume` — mint a fresh resume link

**Auth**: `authenticate`
**Behaviour**: locate the identity's active (non-expired) draft — `404` when none.
Mint a fresh token, replace `resumeTokenHash` (rotation: the previous link stops
working), and return the raw token.

**Response 200**: `{ success, data: { resumeToken, expiresAt, itemCount, total } }`

Rotation is already inherent to the design — `createOrUpdateDraft` mints a new token
on every save and the abandoned-cart job mints one when it emails. Frontend flow:
`POST /users/me/draft/resume` → `router.push('/checkout?resume=' + resumeToken)`.
Expiry is **not** extended by this call.

### 3.3 `DELETE /users/me/draft` — discard

**Auth**: `authenticate` · **Response 200** `{ message: 'Draft discarded' }` ·
**404** when none.

---

## 4. Wishlist

### 4.1 Model + migration

```prisma
model WishlistItem {
  id        String   @id @default(cuid())
  userId    String
  productId String
  createdAt DateTime @default(now())
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  product   Product  @relation(fields: [productId], references: [id], onDelete: Cascade)

  @@unique([userId, productId])
  @@index([userId])
  @@map("wishlist_items")
}
```

Back-relations on `User.wishlistItems` and `Product.wishlistItems`.
Migration: `prisma/migrations/<timestamp>_add_wishlist_items/`.

### 4.2 Endpoints

| Method | Path | Behaviour |
|---|---|---|
| GET | `/users/me/wishlist` | Items newest-first, joined with `name, slug, price, image, stockQuantity, isActive, hasVariants`. |
| POST | `/users/me/wishlist` | `{ productId }` → **idempotent**: a repeat add returns the existing item with `200` (a wishlist toggle is a natural double-tap). `400` when the product is missing or inactive. |
| DELETE | `/users/me/wishlist/:productId` | `200`; `404` when absent. |

Guests are out of scope here — the guest wishlist stays client-side (frontend spec
040 §7).

---

## 5. Draft policy amendments (spec 023)

| Change | Where | Why |
|---|---|---|
| `draftOrderLimiter` becomes **guest-only**: `skip: (req) => !!req.user`, 1h window, max 5 | `middleware/rateLimiter.ts` | The route stays `optionalAuthenticate` — guests must still save drafts for the recovery email. Capping *guests only* is what bounds the bot-abuse vector (an anonymous write that triggers email), while customers are never counted. Amends the 2026-09-18 deviation note in 023 (30/hour, auth-exempt). |
| Job eligibility on **`updatedAt`** | `jobs/abandoned-cart-email.job.ts` | Every save resets the email window, but the job currently measures from `createdAt`. Switching to `updatedAt` makes it literally "6h after they last touched the checkout". |
| `createOrder` **deletes the identity's active draft** | `services/order.service.ts`, inside the existing order transaction | The draft is currently never removed on placement, so a customer who completes checkout is emailed about a cart they already bought. Delete by `userId`, else by `guestEmail`; log the count. |
| A draft save **preserves `lastAbandonedEmailAt`** (only `abandonedCartEmailSent` is reset) | `services/draft-order.service.ts` (`createOrUpdateDraft`) | Previously every save nulled `lastAbandonedEmailAt` too, so the job's per-recipient 24h window only applied across *different* draft rows. A customer who got the reminder, returned, edited their cart and left again could be emailed a **second** time inside 24h. Preserving the timestamp lets the window govern the same row: suppressed for 24h, then eligible again as a genuinely new episode. Same effect for the guest send-link path, which sets both fields. |

**Unchanged**: one email per draft (`abandonedCartEmailSent`), **one per recipient per
24h enforced on the same draft row as well as across rows**, 72h expiry + daily 2 AM
cleanup, fresh token minted at email time, `List-Unsubscribe` honoured.

---

## 6. Password routes (documentation only)

- **Canonical (used by the frontend)**: `POST /auth/change-password` — OAuth guard
  **and** password-reuse prevention; already live and tested.
- **Dormant**: `PUT /users/password` — kept mounted deliberately (may be wired
  elsewhere). `updatePassword()` in `app/actions/user.ts` likewise stays unused.
  Both are documented as reserved so they are not "fixed" into use by accident.

---

## 7. Guest "send me my link" (Phase P2 — optional, droppable)

`POST /orders/draft/send-link` `{ email, _honeypot? }` — lets a returning guest
request a fresh resume link instead of waiting for the 6h email.

- **Identical response whether or not a draft exists** — the endpoint must not reveal
  which email addresses have active carts.
- Draft found → mint a fresh token (rotation) and email it. Not found → no email.
- Honeypot + dedicated limiter (3/hour/IP). No authentication.

---

## 8. Conventions

Standard `ApiResponse` envelope. `401` unauthenticated · `404` missing · `409`
conflict · `400` validation. No new error codes. All `/users/me/*` require
`authenticate`; address ownership checks already exist in `user.service.ts`.

---

## 9. Phases

| Phase | Scope |
|---|---|
| **P0** | §2 mount (+ delete `routes/index.ts` / `example.routes.ts`) + §3 draft endpoints + §4 wishlist model/migration/endpoints |
| **P1** | §5 amendments (guest-only limiter, job `updatedAt`, `createOrder` draft deletion) |
| **P2** | §7 send-link (optional — drop if not wanted) |

---

## 10. Test cases

> Runnable, step-by-step version with Pass/Fail tracking:
> **`specs/040-account-area-api-TEST-CASES.md`** (statuses pre-marked with what the
> 2026-09-20 smoke run already proved). The table below stays as the concise reference.

| ID | Test | Expected |
|---|---|---|
| TC-040-B-001 | `/users/*` smoke | `GET /users/profile` returns the session user; `PUT` updates `fullName`/`phoneNumber` |
| TC-040-B-002 | Address book live | list / create / update / delete + default switching (only one `isDefault`) |
| TC-040-B-003 | Dormant route retained | `PUT /users/password` still responds (not deleted) |
| TC-040-B-004 | Draft summary when none | `GET /users/me/draft` → `200` with `data: null` (not `204` — `apiClient` rejects an empty body) |
| TC-040-B-005 | Summary after save | `200` with correct count/total/items; **the recovery-email token still works afterwards** (GET must not rotate) |
| TC-040-B-006 | Resume mint | `POST /users/me/draft/resume` returns a token that resumes; the previous token now fails |
| TC-040-B-007 | Discard | `DELETE` → `200` (`{ deleted: n }`); subsequent `GET` → `200` with `data: null` |
| TC-040-B-008 | Auth required | all `/users/me/*` → `401` without a session |
| TC-040-B-009 | Wishlist CRUD | add `200` (idempotent, `sendSuccess` not `sendCreated`); duplicate add `200` + still a single row; list; remove `200`; remove-missing `404` |
| TC-040-B-010 | Wishlist validation | unknown product → `404` (`NotFoundError`); inactive product → `400` |
| TC-040-B-011 | **Gap A** | placing an order deletes the active draft → no recovery email afterwards |
| TC-040-B-012 | **Gap B** | the email fires ~6h after the **last** save, once |
| TC-040-B-013 | Never twice | the per-recipient **24h window holds even after a re-save** (`lastAbandonedEmailAt` is preserved, only the sent-flag resets) — and after the window elapses a genuinely new episode emails once |
| TC-040-B-014 | Guest-only limiter | 6th guest save within 1h → `429`; authenticated saves are never counted |
| TC-040-B-015 | Wishlist merge | merge returns `{ added, skipped }`, is idempotent, and skips unknown/inactive products rather than failing |
| TC-040-B-016 | (P2) send-link | identical generic response with and without an active draft |

---

## 11. Verification

- `npx tsc --noEmit` → exit 0 · `npm run build` → exit 0
- Migration applied to the dev database
- Runtime smoke of every new endpoint before the frontend consumes them

---

## 12. Production migration history (BLOCKING GATE)

**Context.** The production database drifted: several features were applied with
`prisma db push` (googleId, variants, promo codes, shipping methods, product badges)
and were **never captured as migration files**. The development database is an import
of production, so both were drifted and `migrate dev` demanded a destructive reset.

**Repaired on development only** (2026-09-14) by baselining:

1. Deleted the 7 stale migration directories.
2. Created `prisma/migrations/0_baseline/migration.sql` — the full current schema
   state (24 tables).
3. `npx prisma migrate resolve --applied 0_baseline` — marks it applied without
   running SQL.
4. Deleted the 7 stale rows from `_prisma_migrations` (kept only `0_baseline`).
5. Applied the bank-transfer migration on top, then the email-types migration.

Current migrations on disk: `0_baseline`, `20260914020628_bank_transfer_payments_and_draft_orders`,
`20260914115723_add_payment_email_types`, `20260918211244_add_order_payment_collected_at`
(+ `add_wishlist_items` once §4 ships).

> `20260918211244_add_order_payment_collected_at` adds `Order.paymentCollectedAt` — the
> COD collection timestamp used by the admin orders "Payment collected on …" line.
> Additive and nullable, so it is safe on a populated database. It is already applied
> to the **development** database and is included in the production `migrate deploy`
> below.

### 12.1 Production procedure — run ONCE, before any production deploy

```bash
# 1. Mark the baseline as applied — NO SQL runs; production already has this state.
npx prisma migrate resolve --applied 0_baseline

# 2. Delete the 7 stale _prisma_migrations rows (migration_name != '0_baseline'):
#    20260607215811_initial_schema
#    20260609210546_simplify_order_model
#    20260625235155_add_original_price_to_products
#    20260627080344_remove_weight_dimensions_add_instock
#    20260701013258_add_multi_category_support
#    20260701015338_add_product_badges
#    20260803182332_add_promo_codes_and_shipping_methods

# 3. Deploy — applies the bank-transfer, email-types and wishlist migrations only:
npx prisma migrate deploy
```

> `add_product_indexes.sql` (a manual script) was removed from the migrations
> directory — its indexes are included in the baseline.

### 12.2 The gate

| Rule | Detail |
|---|---|
| **Never run before testing** | This repair and `migrate deploy` must NOT be executed until the spec 023 / 024 / 039 / 040 test cases have **passed** on the tested build. |
| **Must run before the production merge** | It is a precondition of merging the `023-online-transfer-payment-api` and `039-online-transfer-payment` branches to production. |
| **Never run `migrate dev` / `migrate reset` against production** | Either would try to drop and recreate the schema. |
| **Verify after step 1–2** | `SELECT migration_name FROM _prisma_migrations;` must return exactly `0_baseline` before step 3. |
| **Verify after step 3** | All four migration names present, each with a non-null `finished_at`. |

Because §4 adds `add_wishlist_items`, production receives that migration in the same
`migrate deploy` run — so the repair must complete **before** the 040 backend is
deployed, not after. The same run also applies `add_order_payment_collected_at`
(already live in development).

---

## 13. Effort estimate (revised)

| Item | Days |
|---|---|
| Mount `/users` + delete dead routers + smoke | 0.25 |
| §3 draft recovery endpoints | 0.5 |
| §4 wishlist model + migration + endpoints | 0.75 |
| §5 policy amendments | 0.5 |
| §7 send-link (P2) | 0.5 |
| Test cases + docs | 0.5 |
| Production migration repair + verification (§12) | 0.25 (release step) |
| **Total (P0 + P1)** | **2.0** (+0.25 release) |



