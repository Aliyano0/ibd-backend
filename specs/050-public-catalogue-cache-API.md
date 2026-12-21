# 050 — Public catalogue cache: API notes

No endpoint was added or removed, and no request or response body changed. What changed is **where an answer comes from** and one new response header.

## Response header
| Header | Values | Meaning |
|---|---|---|
| `X-Cache` | `MISS` | The handler ran (and, for an anonymous `200`, the answer was stored) |
| `X-Cache` | `HIT` | Answered from memory: no database query |
| *(absent)* | | The route is not cached, or the request carried `Authorization` |

## Cached endpoints (anonymous `GET` only)
| Endpoint | Lifetime |
|---|---|
| `GET /api/v1/categories/tree-view` | until the next write |
| `GET /api/v1/categories` · `/categories/slug/:slug` · `/categories/slug/:slug/products` · `/categories/:id` · `/categories/:id/products` | 24 h |
| `GET /api/v1/products` · `/products/featured` · `/products/new-arrivals` · `/products/locally-manufactured` · `/products/:id` · `/products/slug/:slug` | 24 h |
| `GET /api/v1/products/:productId/variants` · `/products/:productId/images` · `/products/:productId/specifications` · `/variants/:variantId/images` | 24 h |
| `GET /api/v1/shipping-methods` | 24 h |
| `GET /api/v1/store-settings` | 24 h |

**Not cached:** `GET /api/v1/products/:id/stock` (live stock for cart/checkout), every admin and authenticated route, every non-GET.

## Invalidation
Any write under `/api/v1` that succeeds (status < 400) empties the cache before its response is sent, **except** writes under:
`/auth` · `/csrf-token` · `/users` · `/cart` · `/orders/draft` · `/orders/track` · `/promo-codes/validate` · `/inquiries` · `/webhooks/brevo`.

The abandoned-order sweep also empties it after it returns stock.

## Examples
```http
GET /api/v1/categories/tree-view          → 200, X-Cache: MISS
GET /api/v1/categories/tree-view          → 200, X-Cache: HIT    (no query)
GET /api/v1/categories/tree-view
Authorization: Bearer <admin token>       → 200, no X-Cache      (always the database)
PUT /api/v1/categories/c1   (admin, 200)  → cache emptied
GET /api/v1/categories/tree-view          → 200, X-Cache: MISS   (fresh)
POST /api/v1/categories     (no auth, 401)→ cache kept
```

## Phase 2 (2026-11-09): `imageCount` on variants
`GET /api/v1/products/:productId/variants`: each variant now also carries `imageCount` (number of photos). Additive; no field removed.

```json
{ "id": "cmtu1cy7b…", "name": "2x3", "sku": "2X3", "price": "2500", "stockQuantity": 69,
  "attributes": { "size": "2x3" }, "isDefault": true, "imageCount": 1 }
```
Clients should call `GET /api/v1/variants/:variantId/images` only when `imageCount > 0`.
