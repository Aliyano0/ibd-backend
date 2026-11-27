# 052 — API: brands and publishers

Built so far: the admin routes (phase 1). `GET /brands` and the product fields arrive in phase 2.

All routes are under `/api/v1/admin` and need an **admin** token (`401` without one, `403` for other roles).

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
