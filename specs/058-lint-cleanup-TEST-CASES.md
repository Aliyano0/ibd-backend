# 058 — Backend lint cleanup: test cases

Spec: [058-lint-cleanup.md](./058-lint-cleanup.md) · Run on 2026-12-03, **all pass**.

| # | Case | How | Result |
|---|---|---|---|
| 1 | No lint warnings or errors | `npm run lint:ci` (limit 0) | pass |
| 2 | Types, format, build | `npm run typecheck`, `format:check`, `build` | pass |
| 3 | Behaviour unchanged | Full suite on a new local database after every migration: 114 suites, 2159 tests | pass |
| 4 | Upload result with defaults (product and variant pictures) | `tests/unit/upload-image-result.test.ts`, passed before and after the AI placeholders were removed | pass |
| 5 | Upload result without defaults (campaign and kit pictures) | same file | pass |
| 6 | Phases 1–3 compiled output | `dist` compared before and after each phase; differences reviewed (removed `async`, local variables, the listed restructures) | reviewed |

## Follow-up fixes (2026-12-03)
Each test failed before its fix.

| # | Case | How |
|---|---|---|
| 7 | Typed alt text is stored (product and variant); blank, missing or non-text falls back to the default | `tests/unit/image-alt-text.test.ts` |
| 8 | A Google account with no body is deleted; a password account is asked for the password; a number is refused | `tests/unit/account-deletion-body.test.ts` |
| 9 | Documented Brevo event processed; filter, number, list or no body refused; bad time and reason replaced | `tests/unit/brevo-webhook-payload.test.ts` |
| 10 | The formerly legacy lint rules are errors and the project passes | `npm run lint:ci`, `eslint --print-config` |
| 11 | New product pictures start at 0 or continue after the highest place, also across gaps | `tests/unit/image-upload-order.test.ts` |

Not run then: a real Cloudinary upload, a real XPay call, and email sending (all off locally). Now tracked below.

## Email on a resumed checkout (2026-12-04)

| # | Case | How |
|---|---|---|
| 12 | A resumed draft returns the guest's email, or the account's current email | `tests/unit/variant-selection.test.ts` (live database) |
| 13 | Guest and signed-in shoppers order from the emailed link without retyping | browser, storefront 055 cases 69–70 |

## Open follow-ups: not tested

Added 2026-12-04 at the owner's request. IDs match storefront `specs/055-lint-cleanup-TEST-CASES.md` §12, which also
holds the storefront-only rows.

| ID | Not tested yet | What it needs | Status |
|---|---|---|---|
| F1 | A real XPay call | Live credentials (XPay is parked) | Open |
| F2, F3 | Bank-transfer receipt upload and re-upload against real storage | A test upload target | Open |
| F6 | Real email delivery: saved-checkout link, review invite (only a local catcher was used) | A test mailbox and mail settings that cannot reach customers | Open |
| F7 | A real Cloudinary upload, also after reordering pictures | A test Cloudinary cloud | Open |
| F10 | Anything on production | The owner's go-ahead; read-only checks | Open |

2026-12-04: storefront follow-up F4 found that `updateProfileSchema` refuses phone numbers that registration accepts
(storefront test cases §13, B2). Fixed in the storefront (§14), which now sends the form the API takes.

## "Email me my link" for account holders (2026-12-04)

| # | Case | How it was checked |
|---|---|---|
| 14 | A guest's and an account's saved checkout are found, in any letter case; a new link is issued | `tests/unit/draft-resume-link.test.ts` (live database; the account case fails without the change) |
| 15 | Another address finds nothing and changes nothing | same file |
| 16 | The mail arrives for an account holder and the link restores the checkout | browser, storefront 055 case 95 |
