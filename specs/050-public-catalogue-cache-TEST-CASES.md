# Test cases — public catalogue cache (spec 050)

## Automated — `tests/unit/public-cache.test.ts` (13/13 passing, 2026-11-08)
| # | Case |
|---|---|
| A1 | An anonymous `200` is stored; the identical next request is answered without running the handler (`X-Cache: MISS` → `HIT`) |
| A2 | The key includes the query string (`?page=1` and `?page=2` are separate) |
| A3 | A request with `Authorization` is never served from or stored in the cache, and does not replace the public entry |
| A4 | Error answers (404) are not stored |
| A5 | A 60 s entry is served at 59 s and refetched at 60 s |
| A6 | A `null`-TTL entry (category tree) survives a year and is dropped by a write |
| A7 | At most 500 entries; the oldest is dropped first |
| A8 | `invalidatePublicCache` also clears `products:*` and `categories:*` service caches, and nothing else |
| A9 | A successful catalogue write clears the cache **before** the response ends |
| A10 | Admin feature, order, XPay webhook and category-delete writes clear it |
| A11 | A failed write (400) keeps it |
| A12 | Reads and login/cart/profile/draft/track/inquiry writes keep it |
| A13 | Exempt prefixes match whole path segments only (`/orders/draft` exempt, `/orders/drafty` not) |

Full offline unit set (2026-11-08): **43 suites pass**. Four DB-backed suites under `tests/unit` (`category`, `variant`, `variant-image`, `variant-filtering`) could not open a connection to the dev database (warm-up `SELECT 1` failed) and are unrelated to this change.

## Verified on a local server (dev database, jobs off), 2026-11-08
| # | Steps | Result |
|---|---|---|
| L1 | `GET` tree-view, shipping-methods, store-settings, `products?limit=2`, each twice | `MISS` then `HIT` for all four |
| L2 | `GET` tree-view with `Authorization: Bearer x` | `200`, no `X-Cache` (bypassed) |
| L3 | `GET /products/:id/stock` | no `X-Cache` (never cached) |
| L4 | `POST /categories` without auth (`401`), then `GET` tree-view | still `HIT` (a rejected write keeps the cache) |

## Manual — after deploying to the Space
| # | Steps | Expected |
|---|---|---|
| M1 | `curl -sI https://<space>/api/v1/categories/tree-view` twice | `X-Cache: MISS` then `HIT` |
| M2 | Admin edits a product name, then open its page | New name shows (the edit cleared both caches) |
| M3 | Neon → Monitoring, 24 h after backend 050 **and** frontend 047 are deployed | Long suspended stretches while the site is browsed; no 10-minute wake cycle |
| M4 | Place a test order (sandbox / bank transfer), then open the product page | Stock figure reflects the order on the next visit |

## Phase 2 (2026-11-09): `imageCount`
| # | Case | Result |
|---|---|---|
| B1 | `getVariantsByProduct` returns `imageCount` per variant and no raw `_count`; JSON attributes still parsed (`tests/unit/variant-image-count.test.ts`) | ✅ |
| B2 | The count comes from the same `findMany` (`include: { _count: { select: { images: true } } }`), one query | ✅ |
| B3 | `inactive-visibility.test.ts` still passes (16/16 together with B1–B2) | ✅ |
| B4 | Local server, dev DB, one temporary photo on Whiteboard 2x3: variants answer `imageCount` 1 / 0 / 0 (row removed afterwards) | ✅ |
