# 052 — Progress: brands and publishers (backend)

Spec: [052-brand-filters.md](./052-brand-filters.md) · Frontend: `ibd-frontend/specs/049-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers, approved assignment list | ✅ done | 2026-11-27 | |
| 1. Brand model and admin API | Spec §3, §4 (admin routes) | ✅ done | 2026-11-27 | 1320 tests pass locally |
| 2. Products, filtering, search, counts | Spec §4.1 (`GET /brands`), §5, §6, §7 | ✅ done | 2026-11-27 | 1357 tests pass locally |
| 3. Assignment script | Spec §8; local database only | ⬜ not started | | |
| 4. Production rollout | Spec §10 | ⬜ owner, after spec 051 is live (not before 2026-12-01) | | |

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

