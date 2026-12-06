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
