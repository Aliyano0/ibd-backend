# 052 — API: brands and publishers

The brand management routes are under `/api/v1/admin` and need an **admin** token (`401` without one, `403` for other
roles). The public filter options and the product fields are further down.

## The brand object
```json
{
  "id": "cm…",
  "name": "M&G",
  "slug": "m-and-g",
  "type": "BRAND",
  "displayOrder": 3,
  "isActive": true,
  "createdAt": "2026-11-27T00:00:00.000Z",
  "updatedAt": "2026-11-27T00:00:00.000Z",
  "productCount": 1
}
```
`type` is `BRAND` or `PUBLISHER`. `productCount` counts **active** products. `slug` never changes.

## Routes
| Route | Body | Success |
|---|---|---|
| `GET /brands` | — | `200` `data.brands[]`, hidden ones included, ordered by `displayOrder`, then name |
| `POST /brands` | `name`, optional `type` (default `BRAND`) | `201` brand, added last |
| `PUT /brands/reorder` | `order: [{ id, displayOrder }]` (1–500, no repeats) | `200`; all saved or none |
| `PUT /brands/:id` | at least one of `name`, `type`, `isActive` | `200` brand |
| `DELETE /brands/:id` | — | `200` brand with `isActive: false`; product links are kept |

Restore a hidden brand with `PUT /brands/:id` and `{ "isActive": true }`.

`name` is trimmed and single-spaced, 1–60 characters, with at least one English letter or digit.
Other body fields, `slug` included, are ignored.

## Errors
| Status | When |
|---|---|
| `404` | Unknown brand (for reorder: any unknown ID, and nothing is saved) |
| `409` | The name is taken, ignoring case and spacing. For a hidden brand the message says to restore it |
| `422` | Invalid body, or an update with nothing to change |

## Public: `GET /api/v1/brands`
Filter options for the storefront. No sign-in. Signed as a `service:web` read like other catalogue reads, and served
from the public cache until the next write.

Query (all optional, same meaning as on `GET /products`): `categoryId`, `categoryIds`, `search`, `isFeatured`,
`isNewArrival`, `locallyManufactured`, `minPrice`, `maxPrice`, `inStock`, `brand` (the current selection).

```json
{ "success": true, "data": { "brands": [
  { "id": "cm…", "name": "Dollar", "slug": "dollar", "type": "BRAND", "count": 2 }
] } }
```
- `count`: active products matching every filter **except** `brand`.
- Listed: visible brands with a count above 0, plus selected visible brands (which may show 0).
- A selected slug that is missing from the answer is unknown or hidden.
- Order: the admin's order, then name.

## Products
| Where | Change |
|---|---|
| `GET /products` | New `brand=dollar,piano`: any of these, combined with the other filters. At most 20. Hidden, unknown or unreadable slugs match nothing; an empty value is ignored. `search` also matches a visible brand's name |
| `GET /products`, `GET /products/slug/:slug`, `GET /products/:id` | `brand`: `{ id, name, slug, type }` or `null` (also for a hidden brand). No `brandId` |
| Staff: `GET /products/:id`, `GET /products?includeInactive=true` | `brandId`, and `brand` with `isActive` |
| `POST` and `PUT` on `/products` and `/admin/products` | New optional `brandId`; `null` removes it; not sent = unchanged. Answers include `brandId` and `brand` |

`404` for an unknown `brandId`; `400` when newly assigning a hidden brand (a product can keep the one it has). Nothing
is changed in either case. Other product routes never return `brandId`.

