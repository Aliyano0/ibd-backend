# 052 — Test cases: brands and publishers

Database suites run on the local `ibd_test` database only (spec 051 §7).

## Phase 1: brand model and admin API (2026-11-27)
| Suite | Covers |
|---|---|
| `tests/unit/brand-names.test.ts` (no database) | Name cleaning, the unique key, slugs; request bodies: defaults, ignored fields, rejected names and types, empty updates |
| `tests/unit/brand-admin.test.ts` (database) | Create, order of new brands, duplicate names, numbered slugs, rename keeps the slug, `404`s, hide keeps product links, restore, hidden-name message, active-product counts, reorder (saved, all-or-none, invalid bodies) |
| `tests/unit/route-access.test.ts` (no database) | The five new routes are admin-only: no token, forged token, customer and moderator are refused |

The new tests failed before the code was written.

| Check | Result |
|---|---|
| Whole suite, new database, one worker | 66 suites, **1320 passed** |
| Without a database | 54 suites, 1102 passed; 12 suites / 218 tests skipped |
| Migrations match `schema.prisma` | No difference |
| Format, type check, build | Pass |
| Lint | 0 errors, 289 warnings (the limit; unchanged) |

Not yet run on GitHub. Not tested in a browser: this phase has no screens.
