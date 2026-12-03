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

Not run: a real Cloudinary upload, a real XPay call, and email sending (all off locally).
