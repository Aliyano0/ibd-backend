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

## Phase 2: products, filtering, search, counts (2026-11-27)
| Suite | Covers |
|---|---|
| `tests/unit/brand-products.test.ts` (database) | Filter by one and several brands, with other filters; unknown, hidden and unreadable slugs; search by brand name; filter options: counts, subcategories, other filters, selected brands, hidden and inactive left out, public fields only; public and staff shapes; no `brandId` from featured, category or related-record queries; assign, change, keep, clear, unknown, hidden; cached answers after a rename and a removal |
| `tests/unit/brand-filter-param.test.ts` (no database) | Reading `brand=`: order, case, repeats, unreadable input, the limit of 20 |
| `tests/unit/product-list-cache-key.test.ts` | Each brand selection has its own cache entry; the same selection shares one |
| `tests/unit/internal-signature.test.ts` | `GET /brands` accepts the storefront's static signature; `/admin/brands` does not |
| `tests/unit/route-access.test.ts` | `GET /brands` is public |

The new tests failed before the code was written. Removing one safeguard at a time made tests fail: the brand in the
cache key (7 failed), hiding `brandId` by default (1), the visible-only rule in the filter (1).

| Check | Result |
|---|---|
| Whole suite, new database, one worker | 68 suites, **1357 passed** |
| Format, type check, build | Pass |
| Lint | 0 errors, 289 warnings (the limit) |

Not run on GitHub. Not tried from the storefront: its brand screens are not built yet.
