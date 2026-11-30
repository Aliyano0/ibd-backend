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

## Phases 2–6
Not yet implemented. Add results here as each phase ships (phase 4 and 6 are deferred per owner decision 6).
