# 058 — Progress: backend lint warnings cleanup

Spec: [058-lint-cleanup.md](./058-lint-cleanup.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers | ✅ done | 2026-11-28 | |
| 1. Payments, orders, webhooks | App code | ✅ done | 2026-12-03 | 288 → 222, limit 222; see below |
| 2. Sign-in and users | App code | ⬜ not started | | |
| 3. Remaining app code | App code | ⬜ not started | | |
| 4. Tests | `no-explicit-any` | ⬜ not started | | |

2026-12-03: branch `chore/lint-cleanup` cut from `main`; recount 288 warnings; owner decisions recorded in the spec. No code changed yet; phase 1 is next.

### Phase 1 (2026-12-03)
- Request bodies use the types the route schemas export; stored JSON and Cloudinary answers are typed where they are
  read; `xpaySanitizeError` returns a named type; an optional second address line is allowed to be absent in the
  order email type.
- `async` removed from `getBankDetails`, `getConfig` (XPay) and `webhookHealthCheck`. The compiled output was compared
  before and after: besides these, only local variables for bodies differ.
- Checks: format, lint (222), typecheck, build, and 2157/2157 tests on a new local database.
- Found, not changed: the Brevo webhook checks that `event` and `message-id` exist, not that they are text. Only a
  caller with the webhook secret reaches it. To fix on its own with a test.
