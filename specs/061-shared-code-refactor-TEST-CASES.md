# 061 — Test cases: shared code instead of repeated code (backend)

Spec: [061-shared-code-refactor.md](./061-shared-code-refactor.md) · Local only: unit and integration suites on
`ibd_test`, API answers on `ibd_local` (Docker, port 5455), outside services blank.

## 1. Gate run after every step

| # | Check | Expected |
|---|---|---|
| G1 | `npm run typecheck` | no errors |
| G2 | `npm run format:check`, `npm run lint:ci` | clean, no warnings |
| G3 | `npm test` with the local database | all suites pass, none skipped |
| G4 | `npm run build` (from an empty `dist`) | succeeds |
| G5 | 152 API answers against the baseline (spec §7) | identical |

Baseline on `main` before the work (2026-12-06): 127 suites, 2,281 tests, all passed.

## 2. B1a — exact order copies

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B1a-1 | `ORDER_OPTION_ADVICE`, `parseAddress`, `ORDER_CREATE_USER_SELECT`, `ORDER_CREATE_INCLUDE`, `shapeCreatedOrder` compared by syntax tree (comments ignored) before deleting | identical in both files | ✅ identical |
| B1a-2 | Gate G1–G5 | green | ✅ 127 suites, 2,281 tests; 152 answers identical |

## 3. B2 — product listing in one place

| # | Case | Expected | Result 2026-12-06 |
|---|---|---|---|
| B2-1 | Search of `src`, `tests`, `scripts`, `prisma` for `getProducts` and `getProductBySlug` of `product.service.ts`; every importer of that file listed | no caller (the routes use the controller's names, which call the optimized functions) | ✅ none |
| B2-2 | Helpers left unused afterwards (`attachSaleInfoToProduct(s)` and their types, three imports) found by `tsc` and ESLint | removed until both are clean | ✅ |
| B2-3 | Category expansion for the product list | only in `product-filters.ts` | ✅ (the two category pages keep their own single-category lookup) |
| B2-4 | Gate G1–G5 | green | ✅ 127 suites, 2,281 tests; 152 answers identical |

First gate run failed one test, `manual-order-payment.db` "customers never see staff-only manual-order fields"
(idempotency claim not found). Cause: `manual-order.db.test.ts` cleaned up with `scope startsWith "staff:"`, deleting the
claims of the suite running beside it. Test-only fix, committed separately; the next full run passed.
