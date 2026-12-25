# 071 — API: logging out and the last admin

No new routes. One new optional field.

| Route | Change |
|---|---|
| `POST /auth/logout` `{ "refreshToken" }` | Also ends the access tokens of that login. Still `200` for a login that is already gone |
| Every signed-in and optional sign-in route | `401 TOKEN_REVOKED` when the token's login was logged out |
| `POST /auth/refresh` `{ "refreshToken", "rotate"? }` | `rotate: true` adds `refreshToken` to the answer, to be saved in place of the old one. Without it the answer is as before. `401 TOKEN_REVOKED` when a replaced token comes back; the login is over |
| `DELETE /auth/account` | `403` for the last active admin |
| `PUT /admin/users/:id/role`, `PUT /admin/users/:id/status` | Same `403` answers as before, now also when two requests arrive together |

Access token claims: `userId`, `email`, `role` (not trusted), `tv`, and new `sid`.

`POST /auth/login` takes an optional `rememberMe` (boolean): the login lasts 30 days instead of 7 (§6).
