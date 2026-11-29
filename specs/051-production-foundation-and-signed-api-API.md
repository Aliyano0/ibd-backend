# 051 — API notes

No endpoint, request body or response body changed. What changed is **who may call**.

## Request headers (set by the storefront; never by a browser)
| Header | Visitor | Service (static) | Service (timed) |
|---|---|---|---|
| `X-Internal-Caller` | `visitor` | `service:web` | `service:web` |
| `X-Internal-Signature` | 64 hex | 64 hex | 64 hex |
| `X-Internal-Timestamp` | Unix seconds | *(absent)* | Unix seconds |
| `X-Internal-Client-IP` | visitor's IP | *(absent)* | *(absent)* |
| `X-Internal-Client-UA` | up to 256 characters | *(absent)* | *(absent)* |
| `X-Internal-Request-ID` | may be empty | *(absent)* | may be empty |

`Authorization` and the CSRF headers work as before.

## New error
`403`
```json
{
  "success": false,
  "message": "Invalid or missing request signature",
  "error": { "code": "INVALID_INTERNAL_SIGNATURE" }
}
```
Only in `enforce` mode. The response does not say why; the server log does, as `reason`:

| `reason` | Meaning | First thing to check |
|---|---|---|
| `missing_signature` | No signature header | Is the caller the storefront? Is its secret set? |
| `bad_signature` | Signature does not match | Same secret on both sides; same path, query and body |
| `stale` | Timestamp over 60 s from the server clock | Clock of the caller |
| `bad_caller` | Unknown caller, or visitor headers on a service call | Caller code |
| `invalid_client_ip` | Visitor call without a valid IP | The platform's IP header |
| `non_public_client_ip` | Private or loopback IP in production | A proxy hid the real address |
| `service_not_allowed` | Service call outside its allowlist, with a token, or with a body | Keep the two allowlists in step |

## Behaviour change
For signed visitor calls (in `log` and `enforce`), `req.ip` is the visitor's address, so every rate limiter counts
per visitor.

## Bulk variant endpoints (spec §7.3, admin only)
Reachable since 2026-11-26.

| Endpoint | Body | Notes |
|---|---|---|
| `PUT /api/v1/variants/bulk-update` | `{ "updates": [{ "variantId": "…", "data": { … } }] }`, at most 50 | `data.isDefault` answers 422: use `PATCH /api/v1/products/:productId/default-variant`. 404 if any variant is missing |
| `DELETE /api/v1/variants/bulk-delete` | `{ "variantIds": ["…"] }`, at most 50 | Clears the product's default if it is deleted; clears `hasVariants` when none remain |

## Sizes and colours (spec §7.6)
| Endpoint | Change |
|---|---|
| `POST /api/v1/cart/items` | `400 VARIANT_REQUIRED` when the product has active variants and none is sent |
| `POST /api/v1/orders` | `400 VARIANT_REQUIRED` for such a line (guest items, or saved cart lines); `400` when a `variantId` is not the product's own active variant (a saved cart line whose variant no longer exists stays `404`) |
| `GET /api/v1/products/:id/stock` | `{ available, inStock, requiresOption }` |
| Product lists, by ID, by slug, wishlist | Each product has `variantOptions`: `null` or `{ "fromPrice": 2500, "priceVaries": true }` |

```json
{
  "success": false,
  "message": "Choose an option for \"Whiteboard\". Remove it from your cart, then add it again with the size or colour.",
  "error": { "code": "VARIANT_REQUIRED", "details": { "productId": "…" } }
}
```

## Delivery method (spec §7.7)
`POST /api/v1/orders` requires `shippingMethodId`. Missing, empty or not text: `422` with
`details: [{ "field": "shippingMethodId", "message": "Please select a delivery method" }]`.

## Cancelling and order status (spec §7.8)
`PUT /api/v1/admin/orders/:orderId/status` with `CANCELLED` now restores the order's stock and sets `cancelledAt`.
This route and `/orders/:orderId/cancel` answer `409` when the order's status changed during the request.

## Guest order tracking (spec §7.9)
`POST /api/v1/orders/track` now returns `variantName` and `variantAttributes` on each line, the same fields the
receipt emails use. `product` still carries `slug`, which is what the storefront must link to (`/product/<slug>`).

## Errors that used to be 500
| Request | Now |
|---|---|
| `POST /auth/register` without a body, or with a non-text email | 422 validation error |
| Receipt over 5 MB · product or variant image over 10 MB | 400 `File size exceeds 5MB limit` / `… 10MB limit` |
| More than five images, or a file under an unexpected field | 400 `Too many files, or an unexpected field: …` |

## Environment
| Variable | Where | Purpose |
|---|---|---|
| `INTERNAL_API_HMAC_SECRET` | backend and storefront (same value) | signing, at least 32 characters |
| `INTERNAL_API_HMAC_SECRET_PREVIOUS` | backend | accepted during a rotation |
| `INTERNAL_API_SIGNATURE_MODE` | backend | `off`, `log`, `enforce` |
| `IP_HASH_SECRET` | backend only | keys IP hashes, at least 32 characters |

## Local development
Leave all four empty: nothing is signed or checked. To test signing locally, set the same secret on both sides;
loopback visitor addresses are accepted outside production.

If the local API fails to connect to Neon with `ETIMEDOUT` after about a second (seen in WSL, far from the database
region), start it with `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=3000`.
