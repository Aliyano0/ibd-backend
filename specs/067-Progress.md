# 067: Progress — backend support for better SEO

Spec: [067-seo-catalogue-support.md](./067-seo-catalogue-support.md) · Frontend: `ibd-frontend/specs/065-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| Plan | Spec | ✅ written | 2026-12-14 | Waiting for "start". The e-mail Instagram link (`iqbalbookdepot.pk`, ab6960d) was released from this branch on 2026-12-14 |
| 1. Guarantees | Reserved addresses, stable order, fixed category and product slugs | ✅ released | 2026-12-14 | Live before frontend phase 4. Also: the category tree counts only visible products |
| Product codes | `gtin`, `mpn` | dropped | 2026-12-14 | Owner: no barcodes |

Checks: 2,419 tests on the local test database (10 new), type check, lint, format. The four rule tests fail without the change. The order tests pass either way on a small local table, where Postgres happens to return ties in a steady order.
Live campaigns: none in the live sitemap on 2026-12-14, so no page name is taken. The live database has none either, drafts included.
API: [067-seo-catalogue-support-API.md](./067-seo-catalogue-support-API.md) · Cases: [067-seo-catalogue-support-TEST-CASES.md](./067-seo-catalogue-support-TEST-CASES.md)
