# 058 — Progress: backend lint warnings cleanup

Spec: [058-lint-cleanup.md](./058-lint-cleanup.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers | ✅ done | 2026-11-28 | |
| 1. Payments, orders, webhooks | App code | ✅ done | 2026-12-03 | 288 → 222, limit 222; see below |
| 2. Sign-in and users | App code | ✅ done | 2026-12-03 | 222 → 185, limit 185; see below |
| 3. Remaining app code | App code | ✅ done | 2026-12-03 | 185 → 103, limit 103; app code at 0 |
| 4. Tests | `no-explicit-any` | ✅ done | 2026-12-03 | 103 → **0**, limit 0 |
| 5. Rules as errors | Owner approved | ✅ done | 2026-12-03 | `LEGACY_WARN` removed |
| 6. Follow-up fixes | Findings from phases 1–2 | ✅ done | 2026-12-03 | Alt text, account deletion, Brevo webhook |
| 7. Product image order | With storefront 055 phase 8 | ✅ done | 2026-12-03 | Uploads go after existing pictures |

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

### Phase 2 (2026-12-03)
- Auth and user controllers use types from their validators (auth types added); user and registration services accept
  those types; CSRF cookies are typed where read.
- `async` removed from `getCurrentUser`, `initiateGoogleLogin` and `trackRegistration`. Compiled output otherwise
  unchanged apart from one local variable.
- Checks: format, lint (185), typecheck, build, 2157/2157 tests on a new local database.
- Found, not changed: `DELETE /auth/account` has no body schema. A request with no JSON body, or a password that is not
  text, answers 500 instead of 400. To fix on its own with a test.

### Phase 3 (2026-12-03)
- Product, cart, promo code and shipping method controllers use the types their route schemas export; cleanup job,
  metrics, logger, cache, filters, email parameters and two scripts typed. The Express `id` field moved into
  `types/express.d.ts` (this removes the namespace).
- Removed the four Cloudinary AI placeholders, `analyzeImage`, their types and unused result fields. Product and variant
  uploads still add `altText: "Product image"` and `moderationPassed: true`; the response's `aiAnalysis` serialises as
  before. `tests/unit/upload-image-result.test.ts` was written and passed before the removal.
- Two casts to Prisma update types (bulk variant update, promo code update): Zod optional fields are `| undefined`,
  which `exactOptionalPropertyTypes` refuses; Prisma ignores them.
- Small code-shape changes with the same behaviour: bulk update builds its data without mutating a copy; logger wraps
  its methods with `Object.assign`.
- Checks: format, lint (103), typecheck, build, 2159/2159 tests on a new local database.

### Phase 4 (2026-12-03)
- Real types in 18 test files; `tests/helpers/express-fakes.ts` gives unit tests partial requests, responses and `next`.
- Checks: format, lint (0), typecheck, build, 2159/2159 tests. API notes and test cases written.
- **Proposed, not applied (owner decides):** turn the rules in `LEGACY_WARN` (`eslint.config.mjs`) into errors.

### Rules as errors and follow-up fixes (2026-12-03, owner approved)
- `LEGACY_WARN` removed from `eslint.config.mjs`; the rules are errors. `lint:ci` stays at `--max-warnings 0`.
- Typed alt text on image uploads is now stored. The admin screens send none today, so only API callers see it.
- `DELETE /auth/account` has a body schema. The 500 hit every Google account, which sends no body, so those accounts
  could not be deleted. This is also in `origin/main`.
- Brevo webhook: `event` and `message-id` must be text. Before, an object `message-id` reached `updateMany` as a
  filter (behind the webhook secret). Unusable `ts` and `reason` no longer answer 500.
- Seen, not changed: account deletion checks a password but has only the general API rate limit; password change has
  its own limiter.
- XPay is disabled; the owner will review it when live credentials arrive.

### Product image order (2026-12-03, owner approved)
- The storefront now saves a dragged order through `PUT /images/:id`. Product uploads numbered new pictures from 0, so
  they tied with the saved first picture; they now continue after the highest place (`nextProductImageOrder`).
- Not changed: variant picture uploads still number from 0; nothing reorders those.
- Checks: format, lint (0), typecheck, build, 118 suites / 2174 tests on a new local database.

### Email on a resumed checkout (2026-12-04, with storefront 055)
- Found in end-to-end testing: `GET /orders/draft/:token` gave the saved address but no email, and an order needs one.
  The answer now carries `draftOrder.email`: the account's current email, else the guest's. Additive; no migration.
- **Open follow-ups:** what has not been tested is listed in `058-lint-cleanup-TEST-CASES.md`.

### Emailed link for account holders (2026-12-04, owner: fix the faults found; with storefront 055)
- `POST /orders/draft/send-link` searched only guest checkouts, so an account holder got "we've emailed you" and no
  mail. It now matches the account's email too. No migration, no new setting.
- Storefront fault B2 (phone numbers the profile API refuses) is fixed in the storefront; `updateProfileSchema` is
  unchanged.

### Open faults fixed (2026-12-05, branch `fix/open-faults` from main, with storefront 055)
- Saved checkout link kept on save; `accountCheckout` on resume; two flaky tests fixed. Spec, API and test cases
  updated. Merged into local `main`; not pushed or deployed.
- **Dev database (`ep-autumn-smoke`), checked read-only, nothing written.** `20261201011924_…created_by_staff_relation`
  is recorded failed (the accidental run of 2026-12-05) and 10 migrations are not applied. Its cause is older: on
  2026-11-30 dev ran an earlier draft of `20261130192118_…manual_order_fields` without `order_items.list_unit_price`
  (the recorded checksum differs from the file). The failed run changed nothing else. Marking it rolled back alone
  fails again. Rehearsed on a local copy of dev's table structure, this worked and left only one extra index that dev
  already has (`idx_products_description_gin`):
  1. `ALTER TABLE "order_items" ADD COLUMN "list_unit_price" DECIMAL(65,30);`
  2. `prisma migrate resolve --rolled-back 20261201011924_manual_order_created_by_staff_relation`
  3. `prisma migrate deploy`

  **Applied 2026-12-05 on the owner's word**, after a backup and a second rehearsal on a local restore of it (with the
  data): the three steps, then the recorded checksum of `…manual_order_fields` set to the file's. Dev now: 24 of 24
  applied, "schema is up to date", row counts unchanged (new tables empty), schema equal to a fresh database except the
  extra index dev already had. Two older checksums differ from the files by line endings only; left.

### Continue as guest (2026-12-05, owner; with storefront 055 §24)
- New `POST /orders/draft/:token/continue-as-guest` (API and test cases updated). No migration.

## Released (2026-12-05, owner: "merge then deploy")
- `e76d0bf` pushed, CI green, "Deploy production" run 47545771507: no pending migration, Space running it, health and
  database 200. Storefront `260be56` followed. Not checked live: the saved checkout paths. Go back to `79a5f13`.
