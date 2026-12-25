# 071 — Test cases: logging out and the last admin

✅ pass · ⬜ not run yet

| # | Case | Result |
|---|---|---|
| LO-1 | Two logins of one person, one logs out: its access token (also a renewed one) and refresh token stop; the other works | ✅ `token-revocation.db`; fails on the old code |
| LO-2 | The same after a restart (nothing remembered); logging out twice is not an error | ✅ same |
| LO-3 | The login is asked for once a minute, not on every request | ✅ `auth-revocation` |
| LO-4 | A logout during the check wins | ✅ `auth-revocation` |
| LO-5 | A token made before the release still works | ✅ `auth-revocation` |
| LA-1 | Demoting, deactivating and deleting the last admin are refused; fine with another admin; customers can delete | ✅ `admin-role-change` |
| LA-2 | Removing admins happens one at a time; the second sees what the first did | ✅ `token-revocation.db` |
| LA-3 | Two admins demoting each other at the same moment, 6 rounds against a running backend | ✅ one admin left every time; before: none in 5 of 6 |
| RB-1 | Running backend, 112 checks: false tokens, another customer's records, roles, refunds, manual orders, ended logins | ✅ 2026-12-25, throwaway local database |
| RR-1 | A new token on each use, same login, same end date | ✅ `refresh-rotation.db` |
| RR-2 | No new token for a caller that does not ask | ✅ same |
| RR-3 | 8 parallel calls get one successor | ✅ same |
| RR-4 | A lost answer, 3 days later: still signed in | ✅ same |
| RR-5 | The replaced token within 60 seconds: answered without a successor; later: the login ends with its access tokens | ✅ same |
| RR-6 | A thief refreshing in step with the customer is found out; other devices stay signed in | ✅ same |
| RR-7 | False signature ends nothing; logging out works with an unused successor; a login from before the release is taken along | ✅ same |
| RR-8 | Browser with access tokens of about 2 seconds: 72 pages in 3 tabs, admin pages, lost answers, a stolen cookie | ✅ 2026-12-25, frontend 072 RT-1 to RT-4 |
| RR-9 | On the live site: no `[Security] A replaced refresh token` lines from ordinary customers in the first days | ⬜ after the release |
| CA-1 | 8 requests at once for a customer without a cart: one cart, no error; 4 different products added at once: all kept | ✅ `cart-first-use.db`; both fail on the old code |
| CA-2 | Guests on 3 devices, one item each, sign in to the same account at once, 3 rounds | ✅ browser, 2026-12-25: all 3 items each time; old code lost 2 of 3 in one round |
| LO-6 | On the live site: log out, sign in again | ⬜ after the release |
| CO-1 | One product added 3 times at once: one line with every piece; old doubled lines are joined and counted against the stock | ✅ `cart-order-races.db` |
| CO-2 | One cart ordered from 3 tabs at once: one order, stock taken once | ✅ same; browser with two tabs, 2026-12-25 |
| CO-3 | Something added while ordering is in the order or still in the cart | ✅ same |
| CO-4 | A code for 2 uses, 5 orders at once: 2 orders | ✅ same |
| CO-5 | 10 orders at once with the same 5 products in opposite sequences: none refused | ✅ same; 48 orders against a running backend |
| CO-6 | An option in stock while the product's own number is 0 | ✅ same |
| CO-7 | Account at checkout: small letters, one verification link, sign-in after verifying, no second account, weak password refused | ✅ same |
| CO-8 | Last piece, 4 orders at once: one order; false total, quantity 0, -1, 1.5 and a million: refused | ✅ running backend, 2026-12-25 |
| CO-9 | On the live site: no account addresses with capitals left (query in §5) | ⬜ after the release |
| SI-1 | The database needs 4 seconds to wake: the renewal succeeds. Same with every connection of the pool busy for 3 seconds | ✅ running backend and `refresh-rotation.db`, 2026-12-25; the first failed on the released code |
| SI-2 | 70 renewals of one login in a row: all accepted; the 601st is refused | ✅ running backend and `security-limits` |
| SI-3 | Remember me on, off and not sent: 30, 7 and 7 days, for the login and its token, also after a new token | ✅ `refresh-rotation.db` |
| SI-4 | On the live site: stay signed in through a working day in the admin area | ⬜ after the release |
| PW-1 | A password set at checkout and one changed in the account page have strength 12 and work at sign-in; one stored with strength 10 still works | ✅ `cart-order-races.db` and `token-revocation.db`, 2026-12-25 |
