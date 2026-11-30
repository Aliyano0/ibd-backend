# 053 — Test cases: security hardening

Database suites run on the local `ibd_test` database only (spec 051 §7). No remote database was written.

## Phase 1: ending old logins and hashed tokens (2026-11-30)
| Suite | Covers |
|---|---|
| `tests/unit/auth-token-version.test.ts` (no database) | `tv` written to access and refresh JWTs, absent `tv` = 0, `tokenVersion` returned by both verifiers |
| `tests/unit/auth-revocation.test.ts` (database stubbed) | Row role overrides token role, version behind/ahead → `TOKEN_REVOKED`, inactive/missing user, legacy token without `tv`, 60-second row cache and drop, optional auth as guest vs revoked, `revokeUserTokens` |
| `tests/integration/token-revocation.db.test.ts` (database) | New sessions store only a hash, legacy plain session still refreshes, logout removes a hashed session, reset tokens stored as hashes, legacy plain reset token accepted, hashed reset token accepted, revocation on logout-all / password change / account deletion / role change / deactivation / reset, role taken from the row |
| `tests/unit/admin-role-change.test.ts` | Role change also raises `tokenVersion` and deletes sessions |
| `tests/unit/route-access.test.ts`, `tests/unit/upload-errors.test.ts`, `tests/integration/role-permissions.http.test.ts` | Unchanged route allowlist; token-only callers get a minimal user-row stub (`tests/helpers/no-db-auth-stub.ts`) when the suite never touches a database |

The new tests failed before the code was written: 7/7 token-version cases and all revocation cases initially failed
because the `tv` field, the row lookup and the revocation helper did not exist.

| Check | Result |
|---|---|
| Whole suite with local `ibd_test`, one worker | 77 suites, **1455 passed** |
| Whole suite with no database, one worker | 59 suites passed / 17 skipped, 1162 passed / 284 skipped |
| Migrations applied to `ibd_test` | `20261130000000_token_revocation` only; all 12 applied |
| Format, type check, build | Pass |
| Lint | 0 errors, 286 warnings (cap 288, down from 288) |

Not run on GitHub, dev or production. Not browser-tested: this phase has no screens.

## Phase 2: rate limits and smaller fixes (2026-11-30)
| Suite | Covers |
|---|---|
| `tests/unit/security-limits.test.ts` (no database) | IP + email login failures, 30/IP login cap, successes not counted, reset/verify 10 per IP, password change per user, refresh per token hash, saved-checkout 30 per IP, `retryAfter` in every 429, 2 MB body → 413 |
| `tests/unit/csrf.middleware.test.ts` | A verifying bearer skips CSRF; a forged JWT and a malformed bearer string still get 403 |
| `tests/unit/receipt-token-secret.test.ts` | Dedicated secret signs/verifies, JWT-signed tokens rejected once it is set, fallback to `JWT_SECRET` |
| `tests/unit/route-access.test.ts` | No new routes; the existing allowlist still matches the router table |

The new tests failed before the code was written (11 of 13 initially failed). Every custom limiter key uses upstream's
IPv6-aware `ipKeyGenerator` (56-bit prefix) so addresses in the same prefix share a bucket.

| Check | Result |
|---|---|
| Whole suite with local `ibd_test`, one worker | 79 suites, **1467 passed** |
| Format, type check, build | Pass |
| Lint | 0 errors, 280 warnings (down from 288) |
| `npm audit` | Frontend 0; backend 20 moderate (Jest 30 chain, `node-cron`) — documented, no upgrade (owner decision 8) |

Not run on GitHub, dev or production.

## Phase 3: duplicate orders (2026-11-30)
| Suite | Covers |
|---|---|
| `tests/unit/idempotency-key.test.ts` (no database) | UUID validation and trimming, invalid keys → 422, user-id scope, hashed guest scope, case/space normalisation, different guests, `CHECKOUT_IDEMPOTENCY_REQUIRED` default/invalid values, missing key → 400 `IDEMPOTENCY_KEY_REQUIRED` |
| `tests/integration/order-idempotency.db.test.ts` (8, database) | New key links the order inside the transaction, same key/body replays the order with one stock movement and one email, signed-in replay scoped by user id with only the four safe user fields, changed body → 422, in-flight → 409, stale claim retaken after 2 min, failed attempt releases the claim for a retry, two parallel requests create one order, cleanup keeps 24 h window |

The claim tests were written before the service existed; all 19 failed to load until `idempotency.service.ts`, the header
wiring and the migration were in place; four more unit cases cover the required-key rollout switch. The claim is protected by the `(scope, key)` unique constraint in Postgres,
not by an in-process lock, so it holds across workers.

| Check | Result |
|---|---|
| Whole suite with local `ibd_test`, 2 workers | 81 suites, **1490 passed** |
| Migrations applied to `ibd_test` | `20261130010000_idempotency_keys` only; all 13 applied |
| Format, type check, build | Pass |
| Lint | 0 errors, 280 warnings (cap 288, unchanged) |

Not run on GitHub, dev or production. The replay path loads the order in the same shape `createOrder` returns, so a
retried checkout cannot display a different order or take stock twice.

### Code review finding fixed in phase 3
`ORDER_CREATE_INCLUDE` used `user: true`, which returned the user's password hash, `tokenVersion`, lock state and
`googleId` in the order-creation response — and now in an idempotent replay too, where the body is deliberately
returned unchanged. It is now `user: { select: { id, email, fullName, phoneNumber } }`, exactly the four fields the
storefront's `Order.user` type uses; no storefront change was needed. The signed-in replay case above pins the shape.

## Phase 4: bot check
Deferred — owner decision 6 (2026-11-30): the Turnstile site and secret keys do not exist yet.

## Phase 5: secret rotation runbook (2026-11-30)
`specs/053-secret-rotation-runbook.md` documents every secret by **name only**: where it is set (Space, Vercel,
GitHub, Neon, providers), what breaks while it is wrong, the steps and the verification. It includes the two-step
`INTERNAL_API_HMAC_SECRET` rotation using `_PREVIOUS`, and warns that the owner's `space` git remote URL contains the
Hugging Face token and must be replaced with a credential helper. No values appear in the file or in this suite.

## Phase 6: refresh token rotation
Deferred — owner decision 6 (2026-11-30): the storefront has not yet proven that every refresh path saves the
rotated cookie (see frontend spec 050 §5).

## Phase 7: rollout
Owner step: set `INTERNAL_API_SIGNATURE_MODE=enforce` before pushing, then use the deployment workflow. No push,
merge or production write was made in this session. Before rolling out, review the open follow-ups **F1** (per-item
reads in `createOrder`) and **F2** (shared rate-limit store) recorded in [053-Progress.md](./053-Progress.md).
