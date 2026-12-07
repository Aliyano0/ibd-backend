# 065 — Progress: Google sign-in one-time code (backend)

Spec: [065-google-signin-handoff.md](./065-google-signin-handoff.md) · Storefront: `ibd-frontend/specs/064-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Fault, evidence, design | ✅ written | 2026-12-08 | Waiting for the owner's yes and the §6 decision |
| 1. Table and service | `oauth_handoffs` migration, create and exchange | ✅ | 2026-12-08 | Migration `20261208000000_oauth_handoffs` applied to ibd_local and ibd_test, no drift |
| 2. Routes | Callback redirect with a code, `POST /auth/oauth/exchange` (signed) | ✅ | 2026-12-08 | Callback sets no `oauth_temp_*` cookie; `handleGoogleCallback` no longer starts a session |
| 3. Tests and test-cases file | Database tests, faked-Google run | 🟡 | 2026-12-08 | Unit and DB tests done (full suite 2,408 pass, lint, format, tsc); faked-Google browser run and test-cases file wait for the storefront half |
| 4. Release | Backend first | ⬜ | | Owner's word |
