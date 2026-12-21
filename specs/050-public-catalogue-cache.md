# 050 — Public catalogue cache: browsing must not keep Neon awake

**Status**: ✅ **Phase 1 implemented 2026-11-08** (committed `9f6eea1`, not deployed) · ✅ **Phase 2 implemented 2026-11-09** (uncommitted)
**Docs:** [API](./050-public-catalogue-cache-API.md) · [test cases](./050-public-catalogue-cache-TEST-CASES.md) · [progress](./050-Progress.md)
**Related:** [049](./049-metrics-scrape-neon-autosuspend.md) (scrape and cron jobs), frontend spec `ibd-frontend/specs/047-vercel-usage-and-storefront-caching.md`

## 1. Symptom
After 049 shipped and the Grafana scrape was removed, Neon still woke **about every 10 minutes**, all day. Usage was 32.34 CU-hours in one week, a month's allowance. The owner's timeline (7–8 Nov 2026, PKT):

- wake-ups at :07/:17/:27/…, off the clock. The cron jobs only fire on round minutes (:00/:10/…), so they are not the cause;
- `pg_stat_activity` during a wake showed **no application connection** left open: something connects briefly and leaves;
- the Space's request log showed public routes called from `54.89.250.206` (AWS us-east-1, where Vercel's `iad1` region runs) with user-agent `node`, i.e. the Next.js server.

## 2. Root cause
Almost every public read ran a query on every request. Only product lists (5 min) and product details (10 min) had an in-memory cache. The category tree, shipping methods, store settings (15 s), variants, variant images, featured/new/locally-made lists and category pages all went to the database each time.

Since the frontend moved its data calls into Server Actions (2026-09-06), every page view triggers several of these calls from Vercel: the header's category bar, the store settings, variants on the product page, and the listing page's categories and products. Steady visitor and crawler traffic, roughly one request every 1–2 minutes (≈470 function calls in 12 h), therefore reached Neon often enough that the 5-minute auto-suspend rarely got a chance.

The frontend half of the fix (Vercel caching, fewer browser calls) is frontend spec 047. This spec is the backend half: **even when a request does reach the API, browsing alone must not reach the database.**

## 3. Fix
### 3.1 Read side — `cachePublicResponse(ttl)` (`src/utils/public-cache.ts`)
Route middleware placed in front of the public GET handlers:

- caches **anonymous GETs only**. A request with `Authorization` may be staff, who can see hidden products/variants, so it always reaches the handler and its answer is never stored;
- stores **only `200`** answers (no 404/400/500);
- key = full URL including the query string; **at most 500 entries**, oldest dropped first, so endless `?search=` variations cannot grow memory without bound;
- adds `X-Cache: HIT|MISS` for diagnosis.

| Route | Lifetime |
|---|---|
| `GET /categories/tree-view` | **until the next write** (`null` TTL). The owner asked for a permanent cache because categories rarely change; any write still clears it, so admin edits show at once |
| `GET /categories`, `/categories/slug/:slug`, `/categories/slug/:slug/products`, `/categories/:id`, `/categories/:id/products` | 1 h |
| `GET /products`, `/products/featured`, `/products/new-arrivals`, `/products/locally-manufactured`, `/products/:id`, `/products/slug/:slug` | 1 h |
| `GET /products/:productId/variants`, `/products/:productId/images`, `/products/:productId/specifications`, `/variants/:variantId/images` | 1 h |
| `GET /shipping-methods` | 1 h |
| `GET /store-settings` | 1 h |
| `GET /products/:id/stock` | **never cached**: the cart and checkout need the live figure |

### 3.2 Write side — `clearPublicCacheOnWrite(apiPrefix)` (mounted in `src/app.ts`)
Freshness comes from invalidation, not from the TTL. After **any successful write** (status < 400) under `/api/v1`, the whole public cache is emptied, together with the product/category service caches underneath it (`products:*`, `categories:*`). Otherwise the first read after a write could refill from a stale inner entry and keep it for an hour.

- It clears just **before the response is sent** (by wrapping `res.end`), not on `finish`. The frontend re-reads as soon as it gets the answer, and that read must not find the old entry.
- **Exempt** (frequent, never touch catalogue data): `/auth`, `/csrf-token`, `/users`, `/cart`, `/orders/draft`, `/orders/track`, `/promo-codes/validate`, `/inquiries`, `/webhooks/brevo`. Matching is on whole path segments.
- Everything else clears: admin screens, `/categories`, `/products`, `/variants`, `/shipping-methods`, `/admin/features`, orders (stock), reviews, XPay webhooks. Clearing too often only costs a refill, and a write means the database is awake anyway.

**Why clear everything instead of per key?** Correctness is simple to reason about (no missed key), and the cost is one refill per write on a shop where writes are rare. Per-key invalidation can come later if writes become frequent.

### 3.3 Writes outside HTTP
The abandoned-order sweep (`xpay-reconciliation.job.ts`) puts stock back from a cron job, where the write hook cannot see it. It now calls `invalidatePublicCache()` **after** its transaction commits (clearing inside the transaction could let a read refill the cache before the commit lands).

### 3.4 What is still stale, and for how long
- A change made outside the API (a script, Prisma Studio, a manual SQL edit): up to 1 h (TTL); the category tree until the next API write or a restart.
- The process is single-instance on the Space; a second instance would have its own cache. Each instance's own writes clear only its own cache, so other instances could stay stale for up to 1 h. Revisit (shared cache, or broadcast) if the API is ever scaled out.

### 3.6 Lifetime raised to a day (2026-12-21)
Every "1 h" above is now 24 h ([070](./070-neon-idle-again.md)).

### 3.5 Phase 2 (2026-11-09): variant photo count
`GET /products/:productId/variants` now returns **`imageCount`** on each variant, from `include: { _count: { select: { images: true } } }` in the same query (the raw `_count` is not exposed). The storefront fetches a variant's photos only when `imageCount > 0` (frontend 047 §4.7). Before, the product page asked for every selected variant's images and never displayed them, and Quick View asked even for variants with none.

The answer is cached like every other public read and cleared by any write, including a variant photo upload.

## 4. Expected effect
A product view that reaches the API is answered from memory. Neon wakes only for real work (login, cart, checkout, admin, and the scheduled jobs from 049) and for the first read after each write. Combined with frontend 047, which stops most requests reaching the API at all, the 10-minute cycle should disappear.

**Verify after deploy** (test cases M1–M3): Neon → Monitoring should show long suspended stretches while the site is browsed; `curl -I` on a public route twice shows `X-Cache: MISS` then `HIT`.

## 5. Files
| File | Change |
|---|---|
| `src/utils/public-cache.ts` | **new**: read-side middleware, write-side hook, `invalidatePublicCache()` |
| `src/routes/product.routes.ts` | public GETs wrapped; tree-view cached until the next write; stock route explicitly uncached |
| `src/routes/shippingMethod.routes.ts`, `src/routes/store-settings.routes.ts` | public GET wrapped |
| `src/app.ts` | `clearPublicCacheOnWrite` mounted after the rate limiter, before the routes |
| `src/jobs/xpay-reconciliation.job.ts` | clears the cache after an abandoned-order restock commits |
| `tests/unit/public-cache.test.ts` | **new**: 13 cases |
| `src/services/product.service.ts` | Phase 2: `getVariantsByProduct` adds `imageCount` |
| `tests/unit/variant-image-count.test.ts` | **new**: 2 cases |

## 6. Change log
| Date | Change |
|---|---|
| 2026-11-08 | Spec written and implemented (Phase 1). |
| 2026-11-09 | Phase 2: `imageCount` on variants (§3.5). |
