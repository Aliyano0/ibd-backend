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

## Phase 3: assignment script (2026-11-27)
| Suite | Covers |
|---|---|
| `tests/unit/brand-assignments.test.ts` | The approved list (22 brands, 1 publisher, 29 products, none twice, names the admin form accepts); planning: only needed brands created, order and slugs, reuse of an admin's brand, nothing overwritten, hidden brands skipped, missing and blank products, description fix; arguments; which database may be written (including a `?host=` override, and no password in messages). Database: dry plan writes nothing, apply, second run, a choice made after planning is kept |
| `tests/unit/database-guard.test.ts` | Unchanged and passing after the host check moved to `src/utils/database-host.ts` |

Run by hand with `npm run brands:assign`:
| Case | Result |
|---|---|
| No database in the shell, with a `.env` present | Stops and asks for `DIRECT_URL` |
| `--apply` to a made-up remote host, no confirmation | Refused, nothing written |
| Dry run on `ibd_local` | Plan matches §8.1; 0 brands in the database afterwards |
| Apply on `ibd_local`, then run again | 23 brands, 29 products; second run: nothing to do |

Local server on `ibd_local` (background jobs, email and XPay off): `GET /brands` listed 23 options (Pencils: Dollar,
Dux, Goldfish); `?brand=dollar,casio` returned 6 products; search "casio" found 3; the maths book showed Oxford as
publisher without `brandId`; `/admin/brands` without sign-in answered 401.

| Check | Result |
|---|---|
| Whole suite, new database, one worker | 69 suites, **1381 passed** |
| Without a database | 56 suites, 1134 passed; 13 suites / 247 tests skipped |
| Format, type check (app, and the two script files), build | Pass |
| Lint | 0 errors, 289 warnings (the limit) |

Not run on GitHub, dev or production.

