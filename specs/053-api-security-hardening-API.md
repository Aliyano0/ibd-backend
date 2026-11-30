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
refresh session only. The account lock threshold is now 10 wrong passwords (the new per-email limiter stops earlier).

## Stored tokens

Refresh, password-reset and verification tokens are stored as SHA-256 hex digests. Lookups accept the hash first and
then the old plain value for rows made before the deploy, so existing links and sessions keep working. New sessions
leave the old plain `refreshToken` column empty.

## Client notes

- Treat `TOKEN_REVOKED` like a signed-out answer: clear the session and return to login with a return address. Do not
  retry the request as a guest (storefront spec 050 §1).
- After a password change, sign out and ask for a new login — including on the device that made the change.
