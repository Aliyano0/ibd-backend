# 071 — Logging out ends the login, and the shop always keeps an admin

Date: 2026-12-25 · Storefront part: frontend spec 072 §4.9 · Builds on specs 048 and 053

Found while testing sign-in and roles against a running backend. Roles and ownership held; these did not:

| Fault | Effect |
|---|---|
| The storefront never called `POST /auth/logout` | A copied cookie or refresh token kept working for up to 7 days after a logout |
| `POST /auth/logout` ended the refresh token only | A copied access token kept working for up to 15 minutes |
| `DELETE /auth/account` did not look at the role | The last admin could delete their account; nobody could open Users, Products or Features again |
| Demoting and deactivating counted the admins, then wrote | Two admins removing each other at the same moment left none (5 of 6 tries) |

## 1. Access tokens belong to a login
- The access token carries `sid`, the id of its `sessions` row. Sign-in, Google sign-in and refresh set it. No migration.
- `authenticate` and `optionalAuthenticate` also check that the row exists. If not: `401 TOKEN_REVOKED`, as for the other
  endings of spec 053.
- The answer is remembered for 60 seconds, so this costs one small query a minute for each login in use.
- Logging out remembers "ended" instead of forgetting the entry. A request that read the row just before it was deleted
  cannot bring the login back.
- Other devices of the same person stay signed in. "Log out of all devices" is unchanged.
- A token without `sid` (made before the release, at most 15 minutes old) is let through: the release signs nobody out.

With more than one server process, another process can accept a logged-out access token for up to 60 seconds. Today there
is one.

## 2. The last admin
`services/last-admin.service.ts` locks the rows of the active admins inside the transaction that takes the rights away.
Demoting, deactivating and deleting an account all use it, so a second request waits and then sees that nobody else is
left. Deleting answers `403` *"You are the only admin. Make someone else an admin before you delete this account."*

## 3. Left as it is
Refresh tokens are still not replaced on use (spec 053 §9, owner decision 6).
