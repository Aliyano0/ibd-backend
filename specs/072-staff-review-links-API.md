# 072 — API: review links made by staff

Spec: [072-staff-review-links.md](./072-staff-review-links.md). All answers use the usual envelope (`success`, `message`,
`data`); errors carry `error.code`. Base path `/api/v1`.

## Make a link for an order
`POST /admin/orders/:orderId/review-link` · admin, moderator · no body · 30 in 15 minutes per person (with quick links)

`201`, `Cache-Control: no-store`:
```json
{ "url": "https://iqbalbookdepot.com/review/<token>", "expiresAt": "2027-01-24T10:00:00.000Z",
  "customerName": "Bilal Ahmed", "products": ["Gel pen", "Atlas"] }
```
`url` appears only here: it cannot be read again. `customerName` can be `null`. `products` are those still to be reviewed.
Making another link ends the one before, a planned review email included.

`400` not delivered · refunded · nothing on sale · everything reviewed. `404` unknown order. `429` too many.

## State of an order's link
`GET /admin/orders/:orderId/review-link` · admin, moderator
```json
{ "id": "cm…", "state": "ACTIVE", "channel": "STAFF", "createdAt": "…", "expiresAt": "…", "createdBy": "Sara",
  "reviewed": 1, "total": 3 }
```
| `state` | Meaning |
|---|---|
| `NONE` | No link, and no email planned (`id` and the rest are `null` when there never was one) |
| `EMAIL_WAITING` | The review email is planned |
| `ACTIVE` | A link works |
| `DONE` | Every product on sale is reviewed, by link or from the account |
| `EXPIRED`, `CANCELLED` | It stopped; a refund counts as cancelled |

## Quick link
`POST /admin/review-links` · admin
```json
{ "customerName": "Hina", "productIds": ["cm…"] }
```
Name 2–40 characters without `<` or `>`; 1 to 20 different products. Answer as for an order. `400` a product is not on
sale, `404` unknown product, `422` wrong fields.

## List
`GET /admin/review-links?page=1&limit=20` · admin · links made by staff, newest first
`{ links: [{ …state fields, customerName, products: [name], order: { id, displayNumber } | null }], pagination }`

## Cancel
`DELETE /admin/review-links/:id` · admin; a moderator only for order links (`403` otherwise) · `404` unknown. Twice is fine.

## Changed
- `POST /review-invites/lookup` adds `kind: "ORDER" | "QUICK"`; `firstName` is a first name and can be empty.
- Both public routes: 30 in 15 minutes per visitor (was 10), and refused after a refund.
- `GET /admin/reviews` adds `source` (`ORDER`, `EMAIL_LINK`, `STAFF_LINK`, `QUICK_LINK`) and `linkCreatedBy`.
