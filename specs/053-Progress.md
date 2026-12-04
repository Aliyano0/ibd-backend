# 053 — Progress: aPI security hardening

Spec: [053-api-security-hardening.md](./053-api-security-hardening.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers | ✅ done | 2026-11-30 | All proposed items confirmed/changed in §1; signing `enforce` is an owner rollout step |
| 1. Ending old logins | §3 | ✅ done | 2026-11-30 | 1455 tests pass on local `ibd_test`; format, lint, typecheck, build pass |
| 2. Rate limits and smaller fixes | §4, §7 | ✅ done | 2026-11-30 | 1467 tests pass on local `ibd_test`; lint 0 errors / 280 warnings |
| 3. Duplicate orders | §5 | ✅ done | 2026-11-30 | 1490 tests pass on local `ibd_test`; lint 0 errors / 280 warnings; required key, replay, 409, 422, stale retake, parallel claims |
| 4. Bot check | §6 | ⏸ deferred | | Owner decision 6: no Turnstile site/secret keys yet; implement when the owner creates them |
| 5. Rotation runbook | §8 | ✅ done | 2026-11-30 | `specs/053-secret-rotation-runbook.md`: names, locations, breakage, steps, checks |
| 6. Refresh rotation | §9, proof first | ⏸ deferred | | Owner decision 6: storefront has not yet proven every refresh path saves the rotated cookie |
| 7. Rollout | Owner | ⬜ not started | | Signature mode already `enforce` (owner, 2026-12-04); review the open follow-ups below first |

## Open follow-ups — review before rolling out this branch
Recorded 2026-11-30 from the code review. Both are **pre-existing** and were deliberately not changed in this spec:
neither blocks the build, the tests or the rollout. Review them at the rollout gate alongside the signing mode.

| # | Follow-up | Why it was left out | What to decide |
|---|---|---|---|
| F1 | Batch the per-item product/variant reads in `createOrder` (`src/services/order.service.ts`: guest loop ~line 161, signed-in variant lookup ~line 269) — today that is ~2 queries per line item, and more when variants are involved, before the order transaction starts | A batch rewrite would touch price, variant-ownership, active-status, stock and gift-wrap validation in money/stock code. Spec 053 §5 only asked for idempotency; we were already changing `createOrder` to link the claim inside the transaction. | Open a separate performance task if worthwhile. Keep the atomic per-item stock decrements inside the transaction (~line 555) — they are what prevents overselling. Re-run the order-placement and idempotency suites if it is changed. No action needed to deploy this branch. |
| F2 | A shared rate-limit store instead of `express-rate-limit`'s default in-memory store (`src/middleware/rateLimit*.ts`) | Spec 053 §4 explicitly says keep the in-memory store; §12 lists a shared store as out of scope. The Hugging Face Space runs one instance, so the counters are correct today and need no new service or database writes. | Confirm the deployment is still one instance. If it becomes multi-instance, each process counts separately (5/15 min becomes 5 × N) and counters reset on restart; plan Redis/DB-backed counters with IPv6-aware IP/email-hash keys before scaling out. |

## 2026-11-30
- Session started on `main` (clean); spec and progress read, both `CLAUDE.md` files and `PRD.md` read, storefront partner spec 050 read.
- Re-checked the §2 facts: access tokens are DB-free (JWT only), role comes from the token, refresh tokens are plain text
  and never rotated, `optionalCsrfProtection` skips any `Bearer` header, the body limit is 10 MB, and signing is still in
  `log` mode (051-Progress.md). §4 is therefore built now and gated at rollout, per owner decision 1.
- All proposed numbers and defaults were confirmed (§1). Phases 4 and 6 deferred by owner decision 6.
- Branch `feat/security-hardening` cut from `main`.
- Phase 1 done: migration `20261130000000_token_revocation` (`tokenVersion`, nullable `refreshToken`, unique
  `refreshTokenHash`), `tv` in access + refresh JWTs (absent = 0), `authenticate`/`optionalAuthenticate` read a
  60-second cached user row (role from the row, inactive and version-mismatch → 401 `TOKEN_REVOKED`), and
  `revokeUserTokens` at every trigger: logout-all, reset, both password-change paths, role change, deactivation,
  account deletion, and the out-of-band admin scripts. Refresh/reset/verification tokens are stored as SHA-256
  hashes with a legacy plain-value fallback.
- Tests first: `auth-token-version.test.ts` (7) and `auth-revocation.test.ts` (12) failed before the code; a new
  `token-revocation.db.test.ts` (9) covers hashes, legacy rows and every trigger on local `ibd_test`.
- Route-guard suites that mint tokens without a user row install a minimal stub (`tests/helpers/no-db-auth-stub.ts`)
  before importing the app; this works with and without a test database and stubs no other Prisma model.
- Local Docker database `ibd-local-db` on 127.0.0.1:5433 was started by the owner; migration applied to `ibd_test` only.
- Lint warning count fell from 288 to 286 (0 errors); cap stays at 288. No lint limit was raised.
- Phase 2 done: six new failure-aware limiters (login per IP + email, login per IP, reset/verify token submissions,
  password change per user, refresh per token hash, saved-checkout reads) with IPv6-aware keys and `retryAfter` in
  every 429; CSRF bypass now requires a verifying bearer token; receipt tokens use `RECEIPT_TOKEN_SECRET` with a
  `JWT_SECRET` fallback; JSON/form body limit lowered from 10 MB to 2 MB and oversize bodies now answer 413
  `PAYLOAD_TOO_LARGE` instead of 500.
- `npm audit`: frontend 0 findings; backend 20 moderate (Jest 30 chain, `node-cron`). Owner decision 8: document only,
  no breaking dependency upgrade in this spec.
- Phase 3 done: additive `20261130010000_idempotency_keys` migration (`scope`, `key`, `requestHash`, nullable
  `orderId`, unique `(scope, key)`, index on `createdAt`), `Idempotency-Key` **required** on `POST /orders` (and, by
  the shared service default, on the future `POST /admin/orders`), claim before work, `orderId` linked inside the order transaction, same-shape replay via
  `loadCreatedOrder`, 409 `ORDER_IN_PROGRESS` while running, 422 `IDEMPOTENCY_MISMATCH` for a changed body, stale
  claims retaken after 2 min, failed attempts release the claim, and the daily cleanup deletes claims older than 24 h.
  Guest scope is a SHA-256 of the email, so the transient table holds no addresses.
- New tests first: `tests/unit/idempotency-key.test.ts` (15) and `tests/integration/order-idempotency.db.test.ts` (8),
  the latter against real local `ibd_test` including two requests at the same moment. Whole suite: 81 suites, 1490
  passed; format, type check, build and `lint:ci` pass (0 errors, 280 warnings, cap unchanged at 288).
- Phase 5 done: `specs/053-secret-rotation-runbook.md` — every secret by name only, where it is set (Space, Vercel,
  GitHub, Neon, providers), what breaks, the steps and the check, plus the two-step HMAC rotation and the warning
  about the token in the `space` git remote.
- Storefront partner spec 050 phases 1–3 built in the same session: revoked-session sign-out, retry windows from
  `details.retryAfter`, and one checkout key per attempt. Its phases 4–5 stay deferred with backend 053 phases 4/6.
- Code review (2026-11-30): `ORDER_CREATE_INCLUDE` no longer returns the whole user row with the order — the password
  hash, `tokenVersion`, lock state and `googleId` were exposed on create and on a replay. It now selects only the four
  fields the storefront uses (`id`, `email`, `fullName`, `phoneNumber`); a signed-in replay test pins the shape.
- Rollout decision (2026-11-30, owner decision 9): the key is **required** on both order-creation endpoints. Missing
  header → `400 IDEMPOTENCY_KEY_REQUIRED`; `CHECKOUT_IDEMPOTENCY_REQUIRED=false` is a temporary rollback switch only.
  Backend deploys first, then the single Vercel storefront. `POST /admin/orders` inherits the requirement from the
  shared service when spec 054 adds it.

### First push of this work (2026-12-04)
CI's secret scan failed on four findings in `053-api-security-hardening-API.md` and `idempotency-key.test.ts`: all the
textbook example UUID used as a sample `Idempotency-Key`. Allowlisted in `.gitleaks.toml` by file and value. Every
other CI job passed.
