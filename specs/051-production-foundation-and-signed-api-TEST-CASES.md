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

## First CI run (2026-11-26, commit 2025b05) and fixes
Format, lint and typecheck steps ran before the test step; the Docker build and npm audit passed. Three problems:

| # | Problem | Cause | Fix |
|---|---|---|---|
| C1 | `npm test` hit the 20-minute limit after 593 tests had passed | Two cleanup timers (`utils/cache.ts`, `registrationTracking.middleware.ts`) and the cron jobs started by loading the app kept Jest alive. With one worker (as on the runner) tests run in the main process; with several, Jest ends the workers, which hid it locally | `.unref()` on both timers; `tests/setup.ts` sets `JOBS_ENABLED=false` |
| C2 | gitleaks: 4 `generic-api-key` findings | Made-up keys in `tests/unit/logger-redaction.test.ts`, re-added by reformatting | `.gitleaks.toml`: that rule, that file and those four values only |
| C3 | Semgrep: `tainted-sql-string` | An error message containing "delete"; no SQL (the query is Prisma) | `nosemgrep` for that one rule on that line |

Local check of C1: `jest --maxWorkers=1` in a clean copy without `.env` hung before the fix; after it, exits 0 in about
31 s with 593 passed. Run it this way to reproduce the runner. C2/C3 were checked with gitleaks 8.30.1 and Semgrep
1.179.0: no findings, and a different fake key in the same file is still reported.

**Database job (not required):** 5 suites, 98 tests fail on an empty PostgreSQL 17. The most common error is
``Argument `sku` is missing`` from old test fixtures; some requests also return 401 (not yet traced).

## Database tests and route access (2026-11-26, branch `test/db-suites-route-auth`)
Local Docker PostgreSQL 18 (CI uses 17), `.env` not read. Figures replace the earlier ones above.

| # | Run | Result |
|---|---|---|
| R1 | Fresh database, one worker (as CI) | 63 suites, **1248 passed**, Jest exits |
| R2 | Same database, parallel workers, eight runs in a row | 1248 passed each time |
| R3 | No database, one worker (the `checks` job) | 52 suites, **1046 passed**, 11 suites / 202 tests skipped |
| R4 | Migrations on the empty database, then drift check | applied; no difference |
| R5 | format, typecheck, build; `lint:ci` | pass; 0 errors, 289 warnings (the cap) |
| R6 | gitleaks 8.30.1 on the changed files; Semgrep 1.179.0 | no leaks; 0 findings |

### Do the new tests catch the problems?
| # | Temporary change, then restored | Result |
|---|---|---|
| M1 | Old route order and old bulk handlers | 6 bulk tests fail |
| M2 | Route order fixed, old handlers and validator | the 2 default-variant tests fail |
| M3 | Old route order, access tests only | bulk update and delete reported as answered by another route |
| M4 | Staff check removed from `GET /admin/orders` | the USER case fails |
| M5 | A new route without a line in the list | the route-list test fails |

### New or rewritten files
- `route-access.test.ts` (450): every route × no token, forged token, user, moderator, admin; plus the two
  registration cases.
- `upload-errors.test.ts` (3, no database): receipt over 5 MB, image over 10 MB, unexpected field.
- `variant-image.test.ts` (19, database): upload, add by address, list, update, delete, file type, size and count.
- `bulk-operations.test.ts`: 3 new default-variant cases.

A test-only bug seen in parallel runs: one suite's cleanup deleted every product with `bulk` in its slug, including
another suite's. Cleanup now names only its own records.

## Test database guard (2026-11-27)
`tests/unit/database-guard.test.ts` (16): local and socket addresses allowed; hosted, look-alike, `?host=`,
`?hostaddr=`, LAN, host-less and unreadable addresses refused; either variable alone refused; no credentials in the
message; the opt-out matches one exact host.

End to end, with an invented remote host that cannot resolve:
| # | Run | Result |
|---|---|---|
| G1 | Whole suite, env file pointing at it | all suites refused, 0 tests ran, no connection attempt logged |
| G2 | Opt-out written in the env file, two files in one process | both refused |
| G3 | Opt-out set in the shell, files that open no connection | run and pass |
| G4 | The real `.env` (dev Neon that day), same two files | refused |
| G5 | A harmless value in an env file | still reaches the tests |

G2 failed with the first version (`import "dotenv/config"`): Jest loads that module before the setup file's other
statements, so the env file could set the opt-out. `setup.ts` now reads the opt-out, then calls `dotenv.config()`.

With the guard, the counts above grow by one suite and 16 tests.

## CI on GitHub (2026-11-27, commit 67c47eb, run 45883520515)
All six jobs passed. Database job (PostgreSQL 17): migrations applied, no drift, 64 suites / **1264 passed**.
`checks` job: 53 suites / **1062 passed**, 11 suites / 202 tests skipped. Docker build, npm audit, gitleaks and
Semgrep passed.

## Stock check fix (2026-11-27, spec §7.5)
`tests/unit/product-stock-check.test.ts` (database): the quantity for a stocked product, zero for a sold-out one,
`404` to a visitor for a removed or unknown product. The two quantity cases failed before the fix.

Local: new database, one worker: 65 suites, **1268 passed**. Without a database: 1062 passed, 206 skipped. Format,
type check and build pass; lint 0 errors, 288 warnings (the new limit).

After deploying, check on the storefront: from a product card, adding more than the stock of a product without
variants is refused with a message.

## Variant ownership and required options (2026-11-27, spec §7.6)
`tests/unit/variant-selection.test.ts` (database, 20 cases) and one new case in `product-stock-check.test.ts`.

| Area | Cases |
|---|---|
| Guest orders | Another product's variant refused, nothing written, no stock moved · no variant refused and the product named · one bad line refuses the whole order · inactive variant refused · chosen variant's price and stock used · products with nothing to choose accepted |
| Carts and signed-in orders | Add without a variant refused · another product's refused · saved lines with no variant, or another product's, cannot be ordered |
| Saved checkouts | Lines needing a variant dropped; a stale `hasVariants` flag ignored |
| Answers | `variantOptions` on every product list, by ID, by slug and the wishlist; no variant rows in lists; inactive variants ignored; `requiresOption` on the stock check |

Before the fix, 18 of the first 21 cases failed; the first showed the guest order with another product's variant
**being accepted**. (A cart-only flag tried first was replaced by `requiresOption`, which also serves guests.)

Local: new database, one worker: 66 suites, **1289 passed**. Without a database: 1062 passed, 227 skipped. Format,
type check and build pass; lint 0 errors, 288 warnings.

### Orders affected before the fix (read-only)
Both queries were checked against a planted row in a rolled-back transaction on the local database.

```sql
-- Read-only. Orders affected by the two cart bugs fixed in spec 051 §7.6.

-- 1. A line charged using ANOTHER product's option (price manipulation). Expect no rows.
SELECT o."orderNumber", o."createdAt", o.status, oi."productName", oi."variantName", oi."unitPrice", oi.quantity
FROM order_items oi
JOIN orders o ON o.id = oi."orderId"
JOIN product_variants v ON v.id = oi."variantId"
WHERE v."productId" <> oi."productId"
ORDER BY o."createdAt" DESC;

-- 2. A product that has options now, ordered with none (check the size/colour and the price charged).
--    Rows older than the product's first option are normal.
SELECT o."orderNumber", o."createdAt", o.status, oi."productName", oi."unitPrice", oi.quantity,
       (SELECT min(v.price) FROM product_variants v WHERE v."productId" = oi."productId" AND v."isActive") AS lowest_option_price,
       (SELECT max(v.price) FROM product_variants v WHERE v."productId" = oi."productId" AND v."isActive") AS highest_option_price
FROM order_items oi
JOIN orders o ON o.id = oi."orderId"
WHERE oi."variantId" IS NULL
  AND EXISTS (SELECT 1 FROM product_variants v
              WHERE v."productId" = oi."productId" AND v."isActive" AND v."createdAt" <= o."createdAt")
ORDER BY o."createdAt" DESC;
```

After deploying, check on the storefront: frontend spec 048 test cases V1–V8.

## Secret scan and merge commits (2026-11-27)
The first push containing a merge failed (run 45929019973): `gitleaks scanned 1 of 2 commits`. No secret was found.
Git shows no changes for a merge commit by default, so gitleaks never read one, while the script counted it. That also
meant **a secret typed while resolving a conflict was not scanned**.

`.github/scripts/gitleaks-scan.sh` now compares merges with their first parent, and expects exactly the commits that
have text to read. Checked locally with gitleaks 8.30.1 (checksum as pinned in CI) on throwaway repositories, using a
made-up token generated per run:

| Case | Result |
|---|---|
| Secret in an ordinary commit · only in a merge resolution · added then removed on a merged branch | Found, job fails (the second was **missed** before) |
| Clean merge · `--no-ff` release merge · merge changing nothing · deletion-only commit · empty commit | Passes (all failed before) |
| A range Git cannot read | Fails |
| The failed push, all CI-branch commits since `main`, a simulated release merge | Every commit read, no leaks |

The storefront repository has the same script and needs the same change before it merges.

## Delivery method required (2026-11-27, spec §7.7)
`tests/unit/order-delivery-method.test.ts` (no database, 8 cases): required for cash on delivery, online payment,
bank transfer and signed-in requests; cannot be empty, `null` or a number; accepted when named. 7 failed before the
fix. Two older schema tests now send one. Local: 68 suites, **1299 passed**; without a database 1070 passed, 229
skipped. Format, type check and build pass; lint 0 errors, 288 warnings. Checked through the real checkout screen
with frontend spec 048 §8.

## Not yet run on GitHub (2026-11-27)
The two sections around this note were verified locally (PostgreSQL 18; CI uses 17). The push run for `f054857`
(46017445912) started no job because the Actions limit was used up.

## Cancelling restores stock once (2026-11-27, spec §7.8)
`tests/integration/order-cancel-restock.db.test.ts` (9 cases, real orders): the status menu restores each line and
sets `cancelledAt`, also after confirmed and shipped; a later note restores nothing; no second cancel or reopening;
other status changes leave stock alone; simultaneous cancellations (menu, cancel action, one of each; 5 rounds
each) restore once; a status change racing a cancellation never leaves a live order with restored stock.
`tests/integration/xpay-sweeps.db.test.ts`: one new case cancels an order after the sweep picked it.

Before the fix the new tests failed; "two cancel actions" restored twice. With the order service fixed and the sweep
not yet, the sweep case restored twice. After: the two files passed three runs in a row (16/16); full suite 69
suites, **1309 passed**; format, type check and build pass; lint 0 errors, 288 warnings. Against the running local
API: the shop's stock returned right after the status-menu cancel, a note changed nothing, reopening was refused.
No storefront change.

### Orders cancelled from the old status menu (read-only; run on production before correcting stock)
Lists lines whose stock was not restored. Check each against stock already corrected by hand (the live test order
IBD-SJ243 is listed too). Orders cancelled with the new code set `cancelledAt` and do not appear.

```sql
SELECT o.display_number, o."updatedAt", i."productName", i."variantName", i.quantity
FROM orders o JOIN order_items i ON i."orderId" = o.id
WHERE o.status = 'CANCELLED' AND o."cancelledAt" IS NULL
ORDER BY o."updatedAt" DESC;
```

### Production results (2026-11-29)
The three read-only queries were run against `ep-raspy-hill` in a `BEGIN READ ONLY` transaction. Another product's
option: **0 rows**. Option product ordered with none: **0 rows**. Old status-menu cancellations: **1 row**, the live
test order `IBD-SJ243` named in the test cases; check its stock was corrected by hand.

### Guest tracking shows the chosen option (spec §7.9)
`tests/unit/order-tracking.test.ts`: one case plants a line with `variantName: "Green"`,
`variantAttributes: { colour: "Green" }` and a product slug, then reads the tracking answer back and checks all three
are present. Before the fix the case failed on `variantName`. `tests/unit/internal-signature.test.ts` was not changed.

Local without a database after the fix: 74 suites, 1427 total (1143 passed, 284 skipped); format, types and build
pass; lint 0 errors, 288 warnings. The storefront's matching unit test is `tests/unit/order-item.test.ts`.


