# 053 — API: security hardening

No new endpoints in phase 1. The changes are to how an existing bearer token is accepted.

## Access tokens (spec 053 §3)

- JWT payload gains `tv` (integer). Tokens minted before this release have no `tv` and are treated as version 0, so
  the deploy does not sign anyone out.
- `authenticate` and `optionalAuthenticate` now read the user row (cached in memory for 60 seconds, dropped on every
  revoking change). The role on `req.user` comes from that row, not from the token.
- A token whose user is missing or inactive, or whose `tv` differs from the row's `tokenVersion`, is refused on
  **every** protected and optional-auth route with:

```json
{ "success": false, "message": "Session is no longer valid", "error": { "code": "TOKEN_REVOKED" } }
```

- `optionalAuthenticate` still treats an expired or malformed JWT as a guest. A **revoked** token is never silently
  downgraded to a guest request, so a signed-in checkout cannot be saved as a guest order.
- Expired / malformed tokens keep their existing `TOKEN_EXPIRED` / `TOKEN_INVALID` codes.

## Login endings

A raised `tokenVersion` plus session deletion happens on: `POST /auth/logout-all`, password reset, both password-change
paths (`POST /auth/change-password` and `PUT /users/password`), admin role change (`PUT /admin/users/:id/role`),
deactivation (`PUT /admin/users/:id/status`), and `DELETE /auth/account`. Single-device `POST /auth/logout` removes one
session only; since spec 071 its access tokens end with it. The account lock threshold is now 10 wrong passwords (the new per-email limiter stops earlier).

## Stored tokens

Refresh, password-reset and verification tokens are stored as SHA-256 hex digests. Lookups accept the hash first and
then the old plain value for rows made before the deploy, so existing links and sessions keep working. New sessions
leave the old plain `refreshToken` column empty.

## Rate limits (spec 053 §4)

All limits are in memory, count failures where noted, and answer `429 RATE_LIMIT_EXCEEDED` with
`error.details.retryAfter` in seconds (900 for the limits below).

| Route | Key | Limit |
|---|---|---|
| `POST /auth/login` | visitor IPv6-aware address + lower-cased email, failures | 5 / 15 min |
| `POST /auth/login` | visitor address, failures | 30 / 15 min |
| `POST /auth/verify-email`, `POST /auth/reset-password` | visitor address | 10 / 15 min each |
| `POST /auth/change-password`, `PUT /users/password` | user id, failures | 5 / 15 min |
| `POST /auth/refresh` | SHA-256 of the refresh token | 60 / 15 min |
| `GET /orders/draft/:token` | visitor address | 30 / 15 min |

`/auth/request-password-reset`, `/forgot-password` and `/resend-verification` keep their existing 5 / 15 min IP limit.

## Smaller fixes (§7)

- An `Authorization: Bearer …` header only skips guest CSRF when the JWT actually verifies; a forged or expired token
  is treated as a guest and still needs a CSRF token.
- Receipt tokens use `RECEIPT_TOKEN_SECRET` when set, falling back to `JWT_SECRET`.
- JSON and form bodies are limited to 2 MB; a larger body gets `413 PAYLOAD_TOO_LARGE` (JSON, same error envelope)
  instead of a 500.

## Client notes

- Treat `TOKEN_REVOKED` like a signed-out answer: clear the session and return to login with a return address. Do not
  retry the request as a guest (storefront spec 050 §1).
- After a password change, sign out and ask for a new login — including on the device that made the change.

## Idempotent order creation (spec 053 §5)

`POST /orders` **requires** an `Idempotency-Key` request header (a UUID). A missing header is
`400 IDEMPOTENCY_KEY_REQUIRED`; a present header that is not a UUID is `422 VALIDATION_ERROR`. The
`CHECKOUT_IDEMPOTENCY_REQUIRED=false` environment variable restores the old, unguarded path temporarily during the
cutover rollback only — the steady state is required. The same rule applies to `POST /admin/orders` (spec 054), whose
service inherits it by default.

```http
POST /orders
Idempotency-Key: 3f2504e0-4f89-41d3-9a0c-0305e82c3301
```

| Case | Answer |
|---|---|
| New key | `201` with the created order (as today) |
| Same key, same body, order saved | `201` with **the same order**; no email, no stock movement, no cart change |
| Same key, order still being created | `409 ORDER_IN_PROGRESS`; retry later with the same key |
| Same key, different body (after the order saved) | `422 IDEMPOTENCY_MISMATCH` |
| The attempt failed | The claim is released; retry with the same key works |
| Claim with no order older than 2 minutes | Retaken by the next request |

Errors use the usual envelope:

```json
{ "success": false, "message": "This order is still being processed. Please wait a moment and try again.", "error": { "code": "ORDER_IN_PROGRESS" } }
```

The scope is the user id for a signed-in customer, or a SHA-256 of the guest email. Claims are deleted by the daily
cleanup after 24 hours. Storefront guidance: keep one key per checkout attempt, keep it across retries and reloads,
and make a new one when the order contents change (storefront spec 050 §3).
