# 059 — Full-app test campaign (2026-12-03)

**Status:** run complete, 7 defects fixed (2 backend, 5 storefront). Owner decisions (2026-12-03): D-01, D-02, D-04 and D-05 to D-08 fixed (§5.1); **D-03 open**, policy recommended in §5.2.
**Storefront half:** `ibd-frontend/specs/056-full-app-test-campaign.md` (browser journeys, Core Web Vitals, storefront fixes).
**Test cases:** [059-full-app-test-campaign-TEST-CASES.md](./059-full-app-test-campaign-TEST-CASES.md) · **Progress:** [059-Progress.md](./059-Progress.md)

## 1. Scope

The whole app, both repos, after the 052 brand filters spec: security hardening (053/050), manual orders (054/051),
courier tracking (055/052), review links (056/053) and timed discounts, campaigns and kits (057/054). Layers: unit and
integration, smoke, contract, end-to-end in a real browser, load and performance, security, chaos.

Before testing, the uncommitted spec 057/054 work was committed on `feat/timed-discounts` in both repos (backend
`eb1b16c`, storefront `95716bc`) after green production builds. Nothing was pushed.

## 2. Environment (local only, never production)

| Part | Setting |
|---|---|
| Database | Docker `ibd-local-db` on 127.0.0.1:5455; suites on `ibd_test` (all 5 spec 057 migrations applied there first), live servers on `ibd_local` |
| Backend | `dist/server.js` (production build), `NODE_ENV=development`, jobs off, **`INTERNAL_API_SIGNATURE_MODE=enforce`** with test-only secrets, email/Cloudinary/XPay/monitoring keys blanked |
| Storefront | `next build` + `next start` on :3100, signing with the same test secret, Sentry traffic blocked by a test-only preload (server) and Playwright route (browser) |
| Browser | Playwright 1.63 Chromium at 375, 768 and 1440 px |

Every e2e run went through the storefront with signing **enforced**, so the run doubles as a rehearsal of the spec
053 rollout step: no storefront call was refused for a bad signature in any journey.

## 3. Results by layer

| Layer | Result |
|---|---|
| Backend unit + integration | 107 suites / 2,092 tests pass (after fixes 109 / 2,100). Coverage: lines 71.8 %, statements 71.3 %, branches 64.9 %, functions 75.0 % |
| Storefront unit + component | 64 files / 781 tests pass (after fixes 66 / 796). Coverage: lines 65.5 %, branches 62.2 %, functions 59.8 % |
| Static gates | Typecheck clean both repos; lint backend 288/288, storefront 436/440; Prettier clean; both production builds pass |
| Dependencies | Storefront prod deps 0 findings. Backend prod deps: 1 critical (`cross-spawn` via the Prisma CLI, Windows-only command injection) + 2 moderate (`node-cron` → `uuid`). See D-05 |
| Smoke | 39/39 routes and API checks as expected (`/bulk-order` is a 404 by design while `NEXT_PUBLIC_ENABLE_QUOTE_FORM=false`) |
| Contract | 39 real API answers type-checked against the storefront's declared types; shared signing vectors and `SERVICE_GET_PREFIXES` identical in both repos; signed storefront cache call 5/5 (valid, wrong secret, tampered time, 10-minute replay, no headers). Found F-01 and the type drift in D-07 |
| End-to-end | Guest and customer COD orders, track order, admin fulfilment with courier details, review link → moderation → product page, every admin and account page at 3 widths (135 checks), auth flows. See storefront spec 056 |
| Load | No errors in ~107,000 requests. Oversell race safe. Found F-02 (memory) |
| Performance | API p95 55–400 ms under load; storefront TTFB 13–125 ms. Mobile Core Web Vitals in storefront spec 056 |
| Security | 42 API + 14 browser checks. Found F-03, F-04, D-03, D-04 |
| Chaos | DB outage, backend crash, API down while shopping, retry storm, production-mode errors. Found D-02 |

### 3.1 Load (one local process each, closed loop, 20 s per row)

| Target | Users | req/s | p50 | p95 | p99 | Errors |
|---|---|---|---|---|---|---|
| Storefront `/` | 50 | 121 | 411 ms | 501 ms | 677 ms | 0 |
| Storefront `/products` | 50 | 26 | 1,940 ms | 2,232 ms | 2,237 ms | 0 |
| Storefront `/product/<slug>` | 50 | 141 | 347 ms | 425 ms | 572 ms | 0 |
| API `GET /products?limit=24` | 50 | 596 | 77 ms | 135 ms | 197 ms | 0 |
| API `GET /products/slug/:slug` | 50 | 1,198 | 40 ms | 72 ms | 112 ms | 0 |
| API `GET /categories/tree-view` | 50 | 337 | 135 ms | 242 ms | 324 ms | 0 |
| API search (every query new) | 25 | 100 | 210 ms | 399 ms | 489 ms | 0 |
| API `POST /orders/quote` | 25 | 194 | 128 ms | 162 ms | 204 ms | 0 |

**Oversell race:** 25 simultaneous guest orders for a product with 5 in stock → exactly 5 orders, 5 units, stock 0;
the other 20 got "Insufficient stock … Please try again." (400). Test rows removed, stock restored.

**Retry storm:** the same order sent 5 times at once with one `Idempotency-Key` → one order (201 + four 409 while in
flight); a later replay returned the same order; the same key with a different basket → 422 `IDEMPOTENCY_MISMATCH`.

### 3.2 Chaos

| Experiment | What happened |
|---|---|
| Database paused 25 s under traffic | No errors, but every DB-backed call **hung for the whole pause** and finished when the DB returned; `/health` stayed 200 and `/health/db` gave no answer in 20 s (D-02). Storefront pages stayed 200 from cache |
| Backend killed (`-9`) for 20 s | Storefront `/`, product pages and `/products` stayed 200 from cache; API recovered 2 s after restart, no manual step |
| Shopping with the API down (375 px) | `/products` still listed 45 cached items; add to cart: "Unable to verify stock. Please try again."; track order: "Network error occurred". No raw errors |
| Production-mode errors | Generic message + reference id, no stack or SQL. Malformed JSON and broken `%`-encoding were 500 (F-04) |

## 4. Defects found and fixed

| ID | Sev. | Repo | Defect | Fix | Proof |
|---|---|---|---|---|---|
| F-01 | High | FE | Admin product edit read `isLocallyManufactured`, a name the API never sends, so the box always opened unticked and **every save cleared "locally manufactured"** (since 2026-07-01; 4 of 89 local products carry the flag) | `lib/adminProductForm.ts` reads `locallyManufactured`; `Product` type corrected | Unit test; browser: opens ticked, still true in the DB after Save |
| F-02 | Medium-High | BE | Product-list cache (`utils/cache.ts`) keyed by the visitor's query with no size cap: distinct `minPrice`/search values each stayed for the 5-minute TTL. **Old code: `JavaScript heap out of memory` crash after ~3,100 anonymous requests under a 512 MB heap.** Production signing is still `log`, so the API is reachable directly today | Cap of 500 entries, oldest dropped (same rule as `public-cache.ts`) | `tests/unit/cache-cap.test.ts`; fixed build took 7,439 distinct queries in 60 s under 512 MB with 0 errors |
| F-03 | Medium | FE | Open redirect after sign-in: `/login?callbackUrl=https://evil…` and `//evil…` (and the Google `returnTo`) went straight to `router.push` | `lib/safeRedirect.ts` keeps same-site paths only, used on both pages | Unit tests (12 cases); browser: both evil forms land on `/`, `/user/orders` still works |
| F-04 | Low | BE | Malformed JSON body and broken `%`-encoding in a URL answered 500 (development also echoed the parser's message), counting junk traffic on the 5xx alerts | `error.middleware.ts`: `entity.parse.failed` and `URIError` → 400 `INVALID_INPUT` | `tests/unit/malformed-request.test.ts`; live: both 400 |
| F-05 | Low | FE | Product page said "1 reviews" | Singular/plural | Browser |
| F-06 | Low | FE | `/review/<token>` rendered a second `<main>` inside the layout's `<main>` | `div` | Browser: one `main` |
| F-07 | Low | FE | `X-Powered-By: Next.js` header | `poweredByHeader: false` | `curl -I` |

## 5. Needs an owner decision (not changed)

| ID | Sev. | Finding | Recommendation |
|---|---|---|---|
| D-01 | Medium | The sign-up bot filter (`isSuspiciousName`) refuses names in Urdu script ("عائشہ خان", "محمد علی") and common names: "Fatima-Tuz-Zahra", "Ahmed DeSouza", "Ali McDonald", single-word names over 15 letters. The shopper sees "Please provide a valid name". Checkout is not affected | Allow non-Latin letters, hyphens and inner capitals; keep only the keyboard-mash and digits-only rules |
| D-02 | Medium | Queries on an already-open DB connection have no timeout: during a DB stall every request hangs until the DB returns, `/health/db` hangs, and `/health` keeps saying healthy | Pool `query_timeout`/`statement_timeout` (~15 s) and a 3 s bound on `/health/db` returning 503; point uptime checks at `/health/db` |
| D-03 | Low | Which emails have accounts can be found: register answers 409 "already exists", resend-verification 404/400, and the reset cap answers 400 only for real accounts (unknown emails always 200) | Pick one policy for all three; registration's 409 is the common shop trade-off, so patching only one route gains little |
| D-04 | Low-Medium | Google sign-in `state` is only the base64 return path, no random nonce bound to the browser (login CSRF) | Add a nonce cookie and compare it in the callback |
| D-05 | Low | `cross-spawn` 7.0.6 critical advisory (Windows-only), via the Prisma CLI here and ESLint in the storefront. Not reachable on the Linux Space | `npm audit fix` (patch level) with the next dependency update |
| D-06 | Perf | See storefront spec 056 §4: `/cart` layout shift 0.168 on phones, `/products` is rendered per request (26 req/s at 50 users on one local process), ~320 KB JS on every page | Reserve the cart's height; consider caching `/products` per query |
| D-07 | Low | Storefront types drift from the API: `Category.description` and guest `Order.userId` can be `null`, `User` has `emailVerified` (not `isEmailVerified`), `OrderItem.price` is never sent, product lists carry no `variants`/`specifications`. Code already guards each one | Tidy the types in the lint cleanup spec (055/058) |
| D-08 | Info | `ibd_local` carries leftovers from older suites ("Delete Cat 1-…", "Category To Delete …", XPay fixture products) that show in the category bar and `/products` | Clean the local DB before demos; run DB suites on `ibd_test` only |

Observation: products have no review form on the product page; reviews come only through the emailed link
(`/review/<token>`), matching spec 056/053.

### 5.1 Owner decisions resolved (2026-12-03)

The owner: fix 1 (the gate exists to stop the bot wave of gibberish-name accounts, so it must keep doing that), 2, 4
and 5; **hold 3**. Real hosts carry production only (no staging), so everything below was verified on the local stack.

| ID | Change | Proof |
|---|---|---|
| D-01 | `isSuspiciousName` keeps every spec 008 rule but applies the Latin-letter rules (vowels, capitals, long words) to Latin letters only; `-` `'` `.` separate name parts; one inner capital is a normal shape (McDonald, DeSouza, AbdulRehman); zero-width joiners allowed. New: letters, spaces and `' - .` only, so digits, links and symbols are refused | `tests/unit/suspicious-name.test.ts` (19 real names accepted incl. Urdu, 15 bot shapes refused incl. `mKyQccotXbofaweNh`); browser: "عائشہ خان" and "Fatima-Tuz-Zahra" registered, the bot name refused |
| D-02 | Pool `query_timeout` (driver side, `DATABASE_QUERY_TIMEOUT_MS`, default 20 s, `0` off) + `keepAlive`. **Not** `statement_timeout`: Neon's pooled endpoint accepts only `client_encoding`, `datestyle`, `timezone`, `standard_conforming_strings`, `application_name` at connect, so it would have broken every production connection. `/health/db` answers 503 within 3 s. A database timeout now answers `503 SERVICE_UNAVAILABLE` instead of 500. `/health` stays pure liveness | `tests/unit/db-stall-timeouts.test.ts`; live DB pause: `/health/db` 503 in 3.0 s, API call 503 after 10.1 s (was: hung for the whole pause), 200 again at once after the pause |
| D-04 | Google sign-in: random 32-byte nonce in an HttpOnly SameSite=Lax cookie (path `/api/v1/auth/google`, 10 min, single use) and in `state` (`{ n, r }`, base64url); the callback refuses a missing or different nonce with `/login?error=oauth_state` before calling Google; the backend also keeps only same-site return paths. Storefront login shows "We couldn't confirm your Google sign-in. Please try again." (and the old `oauth_denied` now has a message too) | `tests/unit/google-oauth-state.test.ts` (12); live: 302 to accounts.google.com with matching cookie/state, off-site `returnTo` → `/`, callback without cookie or with another browser's cookie → `/login?error=oauth_state` |
| D-05 | `cross-spawn` 7.0.6 → 7.1.2 in both lockfiles (`npm update cross-spawn`, patch only). Storefront: 0 advisories; backend prod deps: the 2 moderate `node-cron`/`uuid` remain (major upgrade, spec 053 owner decision 8: document only) | `npm audit` |
| D-06 | `/cart` empty state as tall as its loading skeleton (`min-h-screen`), so the footer no longer jumps into view | Phone CLS 0.168 → no shift ≥ 0.01 |
| D-07 | Storefront types match the API: `User.emailVerified`, `Product.variants/specifications` optional, `ProductImage.productId` and `ProductCategory.productId/createdAt` optional, slim `CategoryRef` and `OrderItemProduct`, nullable `Order` fields (`userId`, `user`, `payment`, `notes`, `trackingNumber`, `cancelReason`, `cancelledAt`, `deliveredAt`, `estimatedDelivery`), `OrderItem.price` optional, `OrderAddress.addressLine2/postalCode` nullable; 3 call sites guarded | Contract check: **0 mismatches** across the 39 real answers (was 11 + hidden layers) |
| D-08 | `ibd_local`: 46 test products and 378 test categories from old suites deleted in one transaction (no orders, carts, reviews or kits referenced them; backup taken first). 43 products, 49 categories, 2 kits remain | SQL counts |
| D-03 | **Open** (owner, 2026-12-03) | Not changed. Almost all customers now use guest checkout, so accounts, and which emails have one, matter little today. Recommended policy and work are in §5.2 for when accounts matter again | — |

### 5.2 D-03 open item: account-discovery policy (recommended, not built)

**State today.** Which emails have accounts can be learned from three routes: `POST /auth/register` answers
`409 User with this email already exists`; `POST /auth/resend-verification` answers `404 User not found` for an unknown
email and `400 Email is already verified` for a verified one; `POST /auth/forgot-password` answers the generic `200`
except once a real account hits its daily cap, when it answers `400 Too many password reset requests`. Login is already
generic ("Invalid email or password").

**Why it stays open.** Almost all customers now check out as guests (owner, 2026-12-03), so few accounts exist and the
leak is of little value. Revisit if accounts become common again (loyalty, saved addresses, school or business
customers whose list should stay private).

**Recommended policy when it is picked up:** sign-up may say an email is registered; every other email-only route
gives one answer.

| Route | Change |
|---|---|
| `POST /auth/register` | Keep `409` (helps a returning customer to sign in instead). It is already slow to abuse: 3 attempts per IP per hour, failures counted (`registerRateLimiter`) |
| `POST /auth/resend-verification` | Always `200` "If that email needs verifying, we've sent a new link."; send only for an existing, unverified account under its hourly cap. Storefront: same wording on the resend screen |
| `POST /auth/forgot-password` (and `/request-password-reset`) | When the daily cap is reached, answer the usual `200` and skip the email silently |
| Login | No change |
| Logging | One log line with the hashed IP for each refused or capped request, so a probing run is visible |

Stricter option, only if the customer list itself must stay private: sign-up also answers "check your email" and the
existing owner receives a "Someone tried to sign up with your email" message (needs a new email template).

**Check before relying on any per-IP limit in production:** request signing is still in `log` mode there. Confirm the
storefront's calls carry each visitor's own IP (`X-Internal-Client-IP`); if not, every customer shares one counter (for
sign-up, 3 per hour for everyone).

## 6. Not covered

Real hosting (Vercel, HF Space), real email, Cloudinary uploads and XPay; Google sign-in; bank-transfer receipt upload;
deal switches on (whole-feature pass FE 6 ran the same day, 143 checks × 3 widths); several instances behind a load
balancer; injected network latency between storefront and API. Headless Chromium is a stand-in for real phones.

## 7. Owner steps

1. Decide D-01 to D-04.
2. Push both `feat/timed-discounts` branches when ready (the fixes are commits on top of the 057/054 commits).
3. Before `INTERNAL_API_SIGNATURE_MODE=enforce` in production: the storefront and Space clocks must be in sync
   (signatures older than the window are refused as `stale`; hosted platforms are NTP-synced).
