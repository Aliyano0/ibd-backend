# 065 — Progress: Google sign-in one-time code (backend)

Spec: [065-google-signin-handoff.md](./065-google-signin-handoff.md) · Storefront: `ibd-frontend/specs/064-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Fault, evidence, design | ✅ written | 2026-12-08 | Waiting for the owner's yes and the §6 decision |
| 1. Table and service | `oauth_handoffs` migration, create and exchange | ✅ | 2026-12-08 | Migration `20261208000000_oauth_handoffs` applied to ibd_local and ibd_test, no drift |
| 2. Routes | Callback redirect with a code, `POST /auth/oauth/exchange` (signed) | ✅ | 2026-12-08 | Callback sets no `oauth_temp_*` cookie; `handleGoogleCallback` no longer starts a session |
| 3. Tests and test-cases file | Database tests, faked-Google run | ✅ | 2026-12-08 | Full suite pass, lint, format, tsc; two-host browser run with the storefront branch 18/18; see [TEST-CASES](./065-google-signin-handoff-TEST-CASES.md) |
| 4. Release | Backend first | ✅ | 2026-12-08 | BE main `f28596f`, CI 47924091771 green, "Deploy production" 47924529956 (migration applied to production, smoke test passed), then the storefront. Owner confirmed live: existing and new Google accounts sign in. Rollback: BE `94c0dca` (table can stay) |
