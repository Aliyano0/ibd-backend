# 071 — API: logging out and the last admin

No new routes and no changed request bodies.

| Route | Change |
|---|---|
| `POST /auth/logout` `{ "refreshToken" }` | Also ends the access tokens of that login. Still `200` for a login that is already gone |
| Every signed-in and optional sign-in route | `401 TOKEN_REVOKED` when the token's login was logged out |
| `DELETE /auth/account` | `403` for the last active admin |
| `PUT /admin/users/:id/role`, `PUT /admin/users/:id/status` | Same `403` answers as before, now also when two requests arrive together |

Access token claims: `userId`, `email`, `role` (not trusted), `tv`, and new `sid`.
