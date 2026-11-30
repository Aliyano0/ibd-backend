# 053 — Progress: aPI security hardening

Spec: [053-api-security-hardening.md](./053-api-security-hardening.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers | ✅ done | 2026-11-30 | All proposed items confirmed/changed in §1; signing `enforce` is an owner rollout step |
| 1. Ending old logins | §3 | ✅ done | 2026-11-30 | 1455 tests pass on local `ibd_test`; format, lint, typecheck, build pass |
| 2. Rate limits and smaller fixes | §4, §7 | ✅ done | 2026-11-30 | 1467 tests pass on local `ibd_test`; lint 0 errors / 280 warnings |
| 3. Duplicate orders | §5 | ⬜ not started | | |
| 4. Bot check | §6 | ⏸ deferred | | Owner decision 6: no Turnstile site/secret keys yet; implement when the owner creates them |
| 5. Rotation runbook | §8 | ⬜ not started | | |
| 6. Refresh rotation | §9, proof first | ⏸ deferred | | Owner decision 6: storefront has not yet proven every refresh path saves the rotated cookie |
| 7. Rollout | Owner | ⬜ not started | | Owner will set `INTERNAL_API_SIGNATURE_MODE=enforce` before pushing |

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
