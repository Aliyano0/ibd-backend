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

## 3. The refresh token is replaced on use
Spec 053 §9 put this off until the storefront could prove that it saves every new token. It cannot: of the four places
that refresh, only `/api/auth/session` saves the cookie. So the caller says whether it can save one, and the design does
not depend on the answer arriving. Built at the owner's request on 2026-12-25.

`POST /auth/refresh` takes an optional `rotate`. Without it: a new access token, as before. With it, also a new refresh
token.

| Token presented | Answer |
|---|---|
| The current one | A successor. Parallel calls within 60 seconds get the same one; later a different one, and the first stops being valid |
| The successor | It becomes the current one: its use proves that the browser saved it |
| The one just replaced, within 60 seconds of that proof | An access token, no successor (a call that was still on its way) |
| Any other token we signed for this login | Two parties hold the login: it is ended, `401 TOKEN_REVOKED`, and logged as `[Security]` |

- **A lost answer signs nobody out.** The old token works until the new one is used, however long that takes.
- **A stolen token is found out** when both holders have refreshed, also when they do so in step. Until then the thief can
  use it. Afterwards both must sign in again.
- Only that login ends, not the person's other devices (spec 053 §9 proposed all of them).
- A login still ends 7 days after signing in; replacing the token does not extend it.
- The successor is not stored. It is made again from `nextTokenId` and `nextIssuedAt` and signed with
  `JWT_REFRESH_SECRET`. A token with a false signature ends nothing.
- Four empty columns on `sessions` (migration `20261225120000_refresh_token_rotation`), added before the new code runs.

**Going back** to the older backend after the release signs out people whose browser holds a successor that was not used
yet. The columns can stay.

## 4. A customer's first cart
Found by the repeated sign-in tests; older than this spec. The cart row is made when it is first asked for. When several
requests asked at once (two tabs, or devices signing in together), one made it and the others failed with `409`. At
sign-in the storefront then skipped sending the guest's items to the account until the next page load, so an item could be
missing from an order. `getOrCreateCart` now adds the row only if it is not there and reads it back.

## 5. Carts and orders at the same moment
Found on 2026-12-25 by testing the cart and checkout against a running backend. All older than this spec.

| Fault | Now |
|---|---|
| One product added several times at once became two or three lines | `addToCart` and `addKitToCart` hold the cart (`lockCart`, `src/services/cart-lock.ts`); lines doubled before are joined at the next add |
| One cart ordered from two tabs gave two orders, 4 times of 4: each tab has its own idempotency key | The order holds the cart and refuses (`400`, "Your cart changed…") unless the lines it priced are still there with the same quantity and wrap |
| Something added while the order was being placed was deleted, 5 times of 8 | Only the ordered lines leave the cart |
| A promo code for one use worked on 4 orders placed at once | The use is counted first, which holds the code's row, then both limits are checked (`usePromoCode`) |
| Orders with the same products in another sequence blocked each other: 43 of 48 refused with "Database operation failed" | Stock is always written in one sequence (`src/utils/stock-order.ts`), by orders and by cancellations |
| An option in stock could not be added when the product's own number was 0, which does not count for such products (spec 061 §11) | The cart checks the option only, as the order does |
| An account made at checkout kept capitals in its address, so it could never sign in, and a second account for the same address was possible | `guestEmailSchema` trims and uses small letters |
| Such an account never got its verification email, without which it cannot sign in | Sent after the order; a failure is logged and does not touch the order |
| Checkout accepted a password the sign-up page refuses | Same rules (`passwordSchema`), answer `422` |

An account already saved with capitals is not repaired by this; look for them after the release:
`select id, email from users where email <> lower(email)`.

No migration. An older storefront works with it: a guest's weak password is then refused by the server with its reason.

## 6. Renewals that must not fail, and "Remember me"

On 2026-12-25 the owner was signed out of the admin area in the middle of work. A renewal of the access token could fail
although the login was fine, and the storefront took every failure for the end of the login (frontend 072 §4.15). Both
causes were reproduced on the released code:

| Cause | Before | Now |
|---|---|---|
| §3 renews in a transaction, and Prisma waits 2 seconds for a connection. Neon needs longer to wake up | Failed at a database that wakes in 4 seconds | Every transaction waits up to 10 seconds, like the connection pool (`src/config/database.ts`) |
| `refreshLimiter` allowed 60 renewals per login in 15 minutes. Each call an admin page makes can be one | Refused from about the 60th | 600: only a stop for a loop |

A renewal may now also wait 15 seconds for other renewals of the same login.

**"Remember me"** was sent by the sign-in page and ignored here: every login lasted 7 days. `POST /auth/login` takes
`rememberMe`; with it the login and its refresh token last 30 days. Google sign-ins stay at 7. Renewing still does not extend
a login. No migration.

## 7. One password strength
Sign-up and reset used bcrypt strength 12; an account made at checkout and `PUT /users/password` used 10. All use
`src/utils/password.ts` now, with 12. Existing passwords keep working and get 12 when they are next changed. At checkout the
hash is made before the order's transaction, so other orders do not wait for it.

Argon2id was considered and left for after the server move (owner, 2026-12-25): bcrypt at 12 is sound, and Argon2id
wants about 19 MB of memory per sign-in.
