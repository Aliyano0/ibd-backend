# Test cases — production foundation and signed API (spec 051)

## Automated (2026-11-26, no database)
`npm test`: **50 suites passed, 10 skipped** (database suites); **593 tests passed, 181 skipped**.
`format:check`, `typecheck`, `build` pass. `lint:ci`: 0 errors, 297 warnings (the cap). `npm audit`: 0 high or critical.

`tests/unit/internal-signature.test.ts` — 64/64:
| # | Case |
|---|---|
| A1 | Both repositories' shared vectors produce the expected signatures; timed and static signatures cannot stand in for each other |
| A2 | A signed visitor call is accepted and `req.ip` becomes the visitor's address |
| A3 | The signature covers the exact body bytes; a changed body is refused; a multipart upload is accepted |
| A4 | Refused: no signature, wrong secret, other path, other method, stale or future timestamp, swapped IP, unknown caller, private IP in production, bad IP, malformed signature |
| A5 | Accepted: edge of the 60 s window, previous secret during rotation, loopback outside production |
| A6 | Changing the path's case does not bypass the check |
| A7 | A static signature works on each public read; the same URL always gets the same signature |
| A8 | A static signature is refused on private or admin routes, look-alike prefixes, another URL, writes, with a token, client headers or a body |
| A9 | A timed service call is accepted only for `POST /auth/refresh` |
| A10 | Health, webhooks, Google OAuth, `/metrics`, `/` and preflight are not checked; `/healthz` is |
| A11 | `log` lets a bad call through as unsigned and still applies a good call's visitor IP; `off` does nothing |
| A12 | Configuration: off by default, log with a secret; refuses to start on each half-configured case |
| A13 | IP helpers: normalising, public/private, keyed hashing; logs unchanged until `IP_HASH_SECRET` is set |

## Local end-to-end (2026-11-26, dev database, jobs and email off, `enforce`)
| # | Steps | Result |
|---|---|---|
| L1 | Unsigned `GET` products, category tree, store settings, cart, admin users, CSRF token | `403 INVALID_INTERNAL_SIGNATURE` ✅ |
| L2 | A made-up static signature | `403` ✅ |
| L3 | Unsigned health, Google login, CORS preflight, XPay webhook | `200`, `302`, `200`, and the webhook's own `400 INVALID_SIGNATURE` ✅ |
| L4 | Signed storefront production build | 12 requests, 0 signature failures; route table identical to an unsigned build ✅ |
| L5 | Home, products, a product page and FAQ, three times | 3 API requests on the first pass, **0 on the next two** ✅ |
| L6 | Wrong-password login and unknown order lookup in a browser | Normal error messages; the API saw the browser's IP, logged as a hash ✅ |
| L7 | Open `/user` with an expired access token | `/auth/refresh` accepted as signed, refused only for the fake token ✅ |
| L8 | Synthetic check's signing on two read-only routes | XPay config `200`; cart `401` (past the signature, no user token) ✅ |

## Local walk-through (2026-11-26, local Docker Postgres 18, `enforce`)
A fresh database with a read-only copy of the dev catalogue and store settings (no users or orders) and two
local test accounts. No signature failures in the whole session.

| # | Steps | Result |
|---|---|---|
| D1 | `prisma migrate deploy` on the empty database, then `prisma migrate diff --exit-code` | 11 migrations applied; no drift ✅ |
| D2 | 17 public pages at 375 and 1280 px | All load, no overflow or broken images. `/bulk-order` is 404 with the quote-form flag off (intended) ✅ |
| D3 | Guest cash-on-delivery checkout, then order tracking | Order created and found ✅ |
| D4 | Customer sign-in and five account pages; `/admin/dashboard` as a customer | Pages load; the admin page redirects home ✅ |
| D5 | Admin sign-in and every admin screen (three also at 375 px) | Load without errors; the new order is listed ✅ |
| D6 | Admin changes a price (production storefront build) | The first storefront load shows the new price ✅ |
| D7 | Bank-transfer receipt upload with a fake image | Signature accepted; rejected by the file check (400) before Cloudinary ✅ |

On the **dev server** (`next dev`), D6 kept showing the old price on the loads right after a save and showed the new
one later. The production build did not. Whether the code before this spec did the same was not checked.

Not run locally: XPay payment, a real file or image upload, Google sign-in, registration and emails. Cover these in
`log` mode.

## Manual — before and after each rollout step
| # | Case | Expected |
|---|---|---|
| M1 | `log`: browse, register, log in, Google log in, log out | No `internal signature check failed` from the storefront |
| M2 | `log`: guest and signed-in checkout, XPay payment, bank-transfer receipt upload | Same |
| M3 | `log`: admin product edit, product and variant image upload | Same |
| M4 | `log`: stay signed in past the access token's lifetime, then open `/user` | Still signed in; no failure logged |
| M5 | `log`: log lines carry `iphash:`, and different visitors have different hashes | Yes |
| M6 | `enforce`: repeat M1–M4 | All work |
| M7 | `enforce`: `curl` the products URL | `403` |
| M8 | Deploy workflow with the wrong word, from another branch, or before CI is green | Refused; nothing migrated |
