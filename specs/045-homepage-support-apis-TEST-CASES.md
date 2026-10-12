# 045 — Test cases: inquiries, category photo, product-list cache key

**Automated:** 10 suites, 90 tests (`node --experimental-vm-modules node_modules/jest/bin/jest.js tests/unit/inquiry tests/unit/product-list-cache-key tests/unit/product-include-inactive`). The full `tests/unit` run has 4 failing suites (`category`, `variant`, `variant-filtering`, `variant-image` — integration tests whose setup gets "No token provided"); they fail identically on the original commit, so they predate this work (full run: 71 failing tests before and after; 359 passing). **Live:** exercised against the local backend on the dev database on 2026-10-11.

## Automated

| Suite | Cases |
|---|---|
| `inquiry.validator.test.ts` (30) | phone normalisation (6 accepted formats, 7 rejected); valid submission; trimming and `""` email; 10 rejected inputs (type, name length, phone, email, message length, quantity, area, source); honeypot passes validation; category `imageUrl` accepts Cloudinary + `null`, rejects 4 hostile/invalid URLs on create and update |
| `inquiry.service.test.ts` (6) | saves + notifies once; **IP stored only as a salted hash**; no hash when IP unknown; **honeypot discarded** (nothing stored/sent, looks like success); **owner-email failure does not fail the request**; **name/phone/email/message/IP never appear in logs** |
| `inquiry-email.test.ts` (4) | goes to the owner with a WhatsApp link; school-list label; **HTML escaped in every customer field**; **subject cannot inject a header** |
| `inquiry.controller.test.ts` (3) | **through the real middleware:** service receives the cleaned values (normalised phone, trimmed text, no unknown fields); invalid body never reaches the service; service failure goes to the error handler |
| `inactive-visibility.test.ts` (13) | hidden product / variants / images / specs / variant images / categories / sub-categories / category products: 404 for visitors, available to admins; `?isActive=` ignored for visitors |
| `admin-request.test.ts` (3) | visitor, customer, admin |
| `validate.middleware.test.ts` (6) | body replaced by cleaned output (trim, default, transform); unknown fields dropped; honeypot kept when declared; invalid input leaves body untouched; query and params stay raw |
| `user-address-mass-assignment.test.ts` (3) | caller owns the address even if the data carries another `userId`/`id`; exact fields stored; default handling |
| `product-include-inactive.test.ts` (4) | ignored for a visitor; ignored for a signed-in customer; honoured for an admin; request query not mutated |
| `product-list-cache-key.test.ts` (4) | locally-made vs plain list not shared; include-inactive vs public list not shared; `true` vs `false` kept apart; identical query still cached |

## Live (dev DB, email sending disabled, test rows deleted afterwards)

| # | Case | Expected | Result |
|---|---|---|---|
| L1 | POST with no CSRF headers | 403 | ✅ |
| L2 | POST valid with CSRF pair | 201, row stored | ✅ |
| L3 | POST invalid (short name, bad phone, short message) | 422 with per-field messages | ✅ |
| L4 | POST with honeypot filled | 201, **no row** | ✅ |
| L5 | 6th and 7th request within an hour | 429 `RATE_LIMIT_EXCEEDED`, `retryAfter` 3600 | ✅ |
| L6 | Stored row: phone `0333 235 9864` | `923332359864`, trimmed name/message, email `null`, `ipHash` 32 hex chars (not an IP) | ✅ (after the controller fix; the first run stored the raw phone) |
| L7 | Create category with Cloudinary `imageUrl` | stored and returned | ✅ |
| L8 | `GET /categories` and `GET /categories/tree-view` | include `imageUrl` | ✅ |
| L9 | `GET /products?page=1&limit=9` after a `locallyManufactured=true` request | total 43 (not 4) | ✅ |
| L10 | `includeInactive=true` as visitor / customer token / garbage token (one product deactivated) | same as the public list (42), no error | ✅ |
| L11 | `includeInactive=true` with an admin token | includes the deactivated product (43) | ✅ |
| L12 | Visitor request after the admin one | still 42 (cache not poisoned) | ✅ |
| L13 | With 1 product, 1 variant, 1 top-level and 1 child category hidden: product by id / slug / stock / variants / images / specifications | visitor, customer, bad token → 404; admin → 200 | ✅ |
| L14 | Hidden variant's images; variants of a visible product (3 total, 1 hidden) | visitor 404 / 2 variants; admin 200 / 3 | ✅ |
| L15 | `GET /categories`, `?isActive=false`, by id, by slug, products of a hidden category | visitor: 47 listed, `isActive=false` still 47, hidden → 404; admin: 50 / 3 / 200 | ✅ |
| L16 | Tree-view | visitor 8 top-level, none hidden; admin without the flag 8; admin with `?includeInactive=true` 9 incl. 1 hidden top-level + 2 hidden children | ✅ |
| L17 | Parent category's children | visitor 3, admin 4 | ✅ |
| L18 | `POST /users/addresses` carrying another user's `userId` and a forced `id` | address belongs to the caller, id ignored (was: planted in the other account) | ✅ |
| L19 | Public inquiry with extra `status`/`adminNote` fields | stored `NEW` / no note; invalid body still 422 | ✅ |
| L20 | All dev data restored afterwards | 0 inactive products / variants (1 category was inactive before the test and was left alone) | ✅ |

## Not yet run (needs the owner or production)

| # | Case |
|---|---|
| M1 | Real owner email arrives (Brevo) with a working WhatsApp link — needs `EMAIL_SERVICE=brevo` credentials and is deliberately not sent from development |
| M2 | `prisma migrate deploy` on **production** — a separate, deliberate step; the migration is additive |
| M3 | Rate limits behind the production proxy (`trust proxy` = 1) count the real client IP, not the proxy's |
