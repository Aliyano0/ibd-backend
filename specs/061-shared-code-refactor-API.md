# 061 — API changes (backend)

Spec: [061-shared-code-refactor.md](./061-shared-code-refactor.md). Everything else in this spec leaves the API as it
was. Test cases: [061-shared-code-refactor-TEST-CASES.md](./061-shared-code-refactor-TEST-CASES.md). Not released.

## `POST /api/v1/orders/draft`

`shippingAddress.phoneNumber` and `billingAddress.phoneNumber` must be Pakistani numbers, and are stored as `+92…`,
as on `POST /orders`. Any other value:

```json
422 { "error": { "details": [{ "field": "shippingAddress.phoneNumber", "message": "Invalid Pakistani phone number" }] } }
```

## `GET /api/v1/admin/reports` (admin or moderator)

| Query | Values | Meaning |
|---|---|---|
| `type` | `sales`, `customers`, `inventory` | required |
| `period` | `daily`, `weekly`, `monthly` (default), `custom` | used when `startDate` is absent |
| `startDate` | `YYYY-MM-DD` or date and time | a plain day starts at 00:00 Karachi |
| `endDate` | `YYYY-MM-DD` or date and time | a plain day ends at 23:59:59.999 Karachi; default now |
| `format` | `json` (default), `csv` | |

`?type=sales&startDate=2025-01-01&endDate=2025-01-31` answers `dateRange`
`{ "from": "2024-12-31T19:00:00.000Z", "to": "2025-01-31T18:59:59.999Z" }`. An impossible or unreadable date answers
422 `Invalid date`. The inventory report ignores the dates.

## Added 2026-12-06 (spec §9)

- **`GET /admin/dashboard/stats`** (D1): `startDate` and `endDate` take the same values as the reports (a plain day is a
  whole Karachi day; a date with a time is taken as written; an impossible day answers 422 `Invalid date`).
  `period` without dates (`daily`, `weekly`, `monthly` default, `yearly`) starts at 00:00 Karachi time (D4).
- **`GET /admin/reports`** (D4): the same Karachi start for `daily` and `monthly`. `weekly` is still the last 7 × 24 hours.
- **`GET /admin/orders`** (D5): `startDate` and `endDate` follow the same rule; before, `endDate=2025-01-31` stopped at
  00:00 UTC and left that day out.
- **`GET /admin/users`** (D2): `isActive=true` or `isActive=false` filters by status; any other value answers 422.
- **`GET /admin/orders/pending-verification` and `/admin/orders/verification-history`** (D8): `pagination` is sent as `total, page, limit, totalPages`, like the other lists.
- **`POST /auth/login`, `POST /auth/google`** (D3): the refresh token has a random `jti`; two sign-ins at once both
  succeed. The token format is otherwise unchanged and older tokens still work.
- `GET /admin/orders/pending-verification?timeRange=today` (D4) starts at 00:00 Karachi time.
