# 052 — Progress: brands and publishers (backend)

Spec: [052-brand-filters.md](./052-brand-filters.md) · Frontend: `ibd-frontend/specs/049-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers, approved assignment list | ✅ done | 2026-11-27 | |
| 1. Brand model and admin API | Spec §3, §4 (admin routes) | ✅ done | 2026-11-27 | 1320 tests pass locally |
| 2. Products, filtering, search, counts | Spec §4.1 (`GET /brands`), §5, §6, §7 | ✅ done | 2026-11-27 | 1357 tests pass locally |
| 3. Assignment script | Spec §8; local database only | ✅ done | 2026-11-27 | Applied to `ibd_local`; 1381 tests pass locally |
| 4. Production rollout | Spec §10 | ✅ assigned 2026-11-29; dashboard save pending | 2026-11-29 | Migration applied by deploy run 46295043081. `brands:assign` applied with owner go-ahead: 23 brands created, 29 products assigned, 1 description fixed; re-running is a no-op. Save any brand in the admin dashboard to clear the API and storefront caches |

## 2026-11-27
- Branch `feat/brand-filters` created from the CI-passed foundation branch.
- Spec written. "CTIFREE" corrected to "Citifree" in the **local** database copy only; production is corrected at rollout.
- Phase 1 done: migration `20261127000544_brands` (new table and enum, one nullable column; no data changes),
  brand service, admin routes, validation. `GET /brands` moved to phase 2, where its counts are built.
- The migration is applied to the local `ibd_test` database only. Not applied to `ibd_local`, dev or production.
- Phase 1 committed as `d3e84b1` (not pushed).
- Phase 2 done: `brandId` on create and update, `?brand=` filter and cache key, search by brand name, `GET /brands`
  with counts (signed-read prefix, public cache), brand in list and product page answers, `brandId` hidden by default.
- Found an older stock-check bug (spec §12); left unchanged for the owner to decide.
- Phase 2 committed as `acf8cf4` (not pushed).
- Phase 3 done. On `ibd_local`: migration applied, then the script created 22 brands and 1 publisher and assigned
  29 products; 14 real products and 2 test widgets stayed blank; a second run had nothing to do. No description
  needed correcting there (already corrected by hand). Not run on dev or production.
- The backend, started on `ibd_local`, answered the brand options, filter, search and product page requests.
- For the owner: "M&G Writing Pencils" is not in the Pencils category in the local copy, so M&G does not appear when
  filtering Pencils. Check the product's categories in production.

## 2026-11-29
- Spec 051 was released earlier today; the branch merged cleanly into `main` with the spec 051 §7.9 tracking fix.
- Production deploy (run 46295043081) applied the `20261127000544_brands` migration and left the Space on `419c34d`,
  health 200. `GET /api/v1/brands` answers 200 with an empty list.
- `brands:assign` **was run on production** on 2026-11-29 after the owner's go-ahead, using the pooler URL in the
  shell with `--apply --confirm-host=ep-raspy-hill-bc0m5zfa-pooler.c-16.us-east-1.aws.neon.tech`. The dry run matched
  §8.1 (23 brands, 29 products, 1 description fix, 0 missing); the apply wrote exactly that. A second dry run has
  nothing to do. Direct DB checks: 23 active brands, 29 active products with a brand, Citifree description corrected.
- **One manual step left:** save any brand in the admin dashboard. `GET /api/v1/brands` still answered the cached
  empty list (`X-Cache: HIT`) after the direct write, with a one-hour TTL; the storefront caches the same read under
  its `catalog` tag for a day. A dashboard brand save writes through the API and clears both caches.

## 2026-11-28
- Owner confirmed that Euro Pen and Garden are brands.
- Owner will review the brand assignments for the live products before the rollout. Do not run
  `brands:assign` on production until that review is done and the go-ahead is given.

