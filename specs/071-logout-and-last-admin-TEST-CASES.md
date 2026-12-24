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
| LO-6 | On the live site: log out, sign in again | ⬜ after the release |
