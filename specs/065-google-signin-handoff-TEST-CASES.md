# 065 — Test cases: Google sign-in one-time code (backend)

Spec: [065-google-signin-handoff.md](./065-google-signin-handoff.md) · Storefront cases: `ibd-frontend/specs/064-google-signin-handoff-TEST-CASES.md`

Run on 2026-12-08 against the local throwaway databases only (`ibd_test` for tests, `ibd_local` for the browser run).

## 1. Automated (all pass)

| # | Case | Where |
|---|---|---|
| A1 | A code gives tokens, the user without `password`, and the return path; the session row holds only the refresh-token hash | `tests/integration/oauth-handoff.db.test.ts` |
| A2 | The second use of the same code is refused (401 `Invalid or expired code`) | same |
| A3 | Only the SHA-256 of the code is stored; code is 43 characters; lifetime about 60 s | same |
| A4 | Three requests with one code at the same moment: exactly one succeeds, one session created | same |
| A5 | Expired, unknown and made-up codes get the same refusal and start no session | same |
| A6 | An account switched off after the code was made is refused, no session | same |
| A7 | Writing a new code removes expired rows | same |
| A8 | Deleting the user removes their codes | same |
| A9 | `POST` answers `Cache-Control: no-store`; used code gives 401 | same (HTTP block) |
| A10 | Missing, short, oversized or non-string code: 422 before the database | same (HTTP block) |
| A11 | Callback redirects to `${FRONTEND_URL}/auth/google/callback?code=…&returnTo=…` and sets no `oauth_temp_*` cookie; state checks unchanged | `tests/unit/google-oauth-state.test.ts` |
| A12 | `handleGoogleCallback` starts no session and returns no tokens | `tests/unit/google-auth-library.test.ts` |
| A13 | The exchange path is refused without the storefront's signature and accepted with it (it is not under the unsigned `/auth/google/` prefix) | `tests/unit/internal-signature.test.ts` |
| A14 | The new route is listed as public in the route inventory | `tests/unit/route-access.test.ts` |

Gates: full backend suite 2,408 tests pass (before the added route entry, which re-ran 684 pass in its file), `eslint . --max-warnings 0`, `prettier --check .`, `tsc --noEmit`. `prisma migrate deploy` applied `20261208000000_oauth_handoffs` to both local databases and `prisma migrate diff` reported no drift.

## 2. Browser run with faked Google (two hosts, as in production)

Backend at `127.0.0.1:5102`, storefront at `localhost:3202` (different hosts, so cookies cannot cross, as on the Space and the storefront). Google's two calls answered by a preload; nothing left the machine (a block on `google.com` logged no request). Script: scratchpad `handoff-e2e.mjs`, 18 of 18 checks pass: redirect carries a 43-character code; no `oauth_temp_*` cookie on either host; the browser lands on the return path with the Google account signed in; one exchange only; one handoff row, used; stored value is a 64-character hash; replaying the used code in another browser shows the error page and signs nobody in; an expired code does the same.

## 2b. Same run with request signing enforced

Both servers with a throwaway random secret and `INTERNAL_API_SIGNATURE_MODE=enforce`: the 18 checks pass again, so the storefront's server action signs the exchange (through `backendFetch`) and the backend accepts it. Direct unsigned calls to the exchange and to `/products` are refused with 403 `INVALID_INTERNAL_SIGNATURE`.

## 3. Not run here

- Real Google, the production Space, the migration on production. The production secret itself (a throwaway one was used).
- Release order and the live checks are in `065-Progress.md`.
