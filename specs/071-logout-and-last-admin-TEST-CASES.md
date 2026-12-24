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
| LO-6 | On the live site: log out, sign in again | ⬜ after the release |
