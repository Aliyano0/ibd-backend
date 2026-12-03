# 059 — Test cases: full-app test campaign (backend and API)

Run 2026-12-03 against the local stack in spec §2 (signing `enforce`). Browser journeys are in
`ibd-frontend/specs/056-full-app-test-campaign-TEST-CASES.md`. ✅ pass · 🔧 failed, fixed and re-verified · ⚠ owner decision.

## Contract

| # | Case | Result |
|---|---|---|
| CT-1 | 39 live API answers (catalogue, kits, campaigns, quote, cart, orders, profile, wishlist, admin lists and deals) assignable to the storefront's response types | 🔧 F-01 (`locallyManufactured`); type drift D-07 ⚠ |
| CT-2 | `tests/fixtures/internal-signing-vectors.json` identical in both repos | ✅ |
| CT-3 | `SERVICE_GET_PREFIXES` and `SERVICE_DENIED_PREFIXES` identical, same order | ✅ |
| CT-4 | Backend-signed `POST /api/revalidate-catalog`: valid 200; wrong secret, tampered time, 10-minute-old, no headers 401 | ✅ |

## Load and concurrency

| # | Case | Result |
|---|---|---|
| LD-1 | Catalogue, search, quote and health under 25–50 users, 0 errors (table in spec §3.1) | ✅ |
| LD-2 | 25 simultaneous orders, 5 in stock → 5 orders, stock 0, 20 clear refusals | ✅ |
| LD-3 | 2,500+ distinct `minPrice` queries: memory bounded; under a 512 MB heap the service stays up | 🔧 F-02 (old code crashed: heap out of memory) |
| LD-4 | Mixed load then 20 s idle: memory returns (257 → 680 → 326 MB) | ✅ |

## Security (API, requests signed as the storefront would forward them)

| # | Case | Result |
|---|---|---|
| SE-1 | Customer B reads / cancels customer A's order, reads A's receipt → 403 | ✅ |
| SE-2 | Track order with the right number and a wrong email → 404, no address | ✅ |
| SE-3 | Customer token on 6 admin routes → 403 | ✅ |
| SE-4 | `role: ADMIN` in profile update and in registration ignored; registration stays unverified | ✅ |
| SE-5 | Client `price`/`total`/`discount` in quote and order ignored (stored Rs. 680 = 280 + 400 delivery) | ✅ |
| SE-6 | Quantity −1, 0, 1.5, 10⁹ → 422 | ✅ |
| SE-7 | Guest order without CSRF pair → 403 | ✅ |
| SE-8 | JWT with edited role, `alg: none`, guessed key → 401; token dead right after logout-all | ✅ |
| SE-9 | Signed call replayed after 10 minutes, body changed after signing, visitor IP swapped → 403 | ✅ |
| SE-10 | SQL-like and odd strings in `search` and `sort` → no 5xx, no SQL or stack in the answer | ✅ |
| SE-11 | Prototype-pollution keys in a body handled; 3 MB body → 413 | ✅ |
| SE-12 | Malformed JSON and broken `%`-encoding → 400 without parser text | 🔧 F-04 |
| SE-13 | Helmet headers, HSTS, no `x-powered-by`; `/metrics` without bearer → 401 | ✅ |
| SE-14 | Production mode: generic 500 message with reference, no stack | ✅ |
| SE-15 | Forgot password: same body for known and unknown email | ✅ body · ⬜ D-03 open (cap answers 400 only for real accounts; spec §5.2) |
| SE-16 | Sign-up name filter accepts real names (Urdu, "Fatima-Tuz-Zahra", "Ali McDonald") and still refuses `mKyQccotXbofaweNh`, `asdfgh`, "User 123", links | 🔧 D-01 |
| SE-17 | Google sign-in: start sets an HttpOnly nonce cookie matching `state`; callback without it or with another browser's → `/login?error=oauth_state`; off-site `returnTo` → `/` | 🔧 D-04 |

## Chaos

| # | Case | Result |
|---|---|---|
| CH-1 | DB paused: storefront pages served from cache; `/health/db` 503 within 3 s; API calls answer 503 `SERVICE_UNAVAILABLE` within ~10–20 s instead of hanging; recovery immediate | 🔧 D-02 |
| CH-2 | Backend killed: storefront pages stay 200; API back 2 s after restart | ✅ |
| CH-3 | Same order 5× at once with one idempotency key → one order; replay → same order; different basket → 422 | ✅ |
