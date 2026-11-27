# 052 — Progress: brands and publishers (backend)

Spec: [052-brand-filters.md](./052-brand-filters.md) · Frontend: `ibd-frontend/specs/049-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers, approved assignment list | ✅ done | 2026-11-27 | |
| 1. Brand model and admin API | Spec §3, §4 (admin routes) | ✅ done | 2026-11-27 | 1320 tests pass locally |
| 2. Products, filtering, search, counts | Spec §4.1 (`GET /brands`), §5, §6, §7 | ⬜ not started | | |
| 3. Assignment script | Spec §8; local database only | ⬜ not started | | |
| 4. Production rollout | Spec §10 | ⬜ owner, after spec 051 is live (not before 2026-12-01) | | |

## 2026-11-27
- Branch `feat/brand-filters` created from the CI-passed foundation branch.
- Spec written. "CTIFREE" corrected to "Citifree" in the **local** database copy only; production is corrected at rollout.
- Phase 1 done: migration `20261127000544_brands` (new table and enum, one nullable column; no data changes),
  brand service, admin routes, validation. `GET /brands` moved to phase 2, where its counts are built.
- The migration is applied to the local `ibd_test` database only. Not applied to `ibd_local`, dev or production.

