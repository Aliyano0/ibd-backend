# 071 — Progress: logging out and the last admin

Spec: [071-logout-and-last-admin.md](./071-logout-and-last-admin.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 1. Find | Sign-in and role checks against a running backend | ✅ done | 2026-12-25 | Four faults |
| 2. Logout | `sid` in the access token | ✅ built | 2026-12-25 | §1, branch `fix/logout-ends-session` |
| 3. Last admin | Lock and delete-account rule | ✅ built | 2026-12-25 | §2, same branch |
| 4. Checks | Suites, type check, browser | ✅ done | 2026-12-25 | 2,521 tests |
| 4b. Refresh token | Replaced on use | ✅ built | 2026-12-25 | §3, branch `feat/refresh-token-rotation`; one migration; 2,532 tests |
| 4c. First cart | Several first requests at once | ✅ built | 2026-12-25 | §4, branch `fix/cart-first-use` |
| 4d. Cart and orders | Several things at the same moment, accounts made at checkout | ✅ built | 2026-12-25 | §5, same branch, no migration; 2,542 tests |
| 5. Release | Push, CI, migration, deploy | ✅ live | 2026-12-25 | `ec1ca4b`. Migration run by hand on `ep-bold-wildflower` (production since 2026-12-22), then `git push space main`. No account with capitals in its address. Left: LO-6 and RR-9 |
| 6. Stay signed in | Patient renewals, higher limit, Remember me | ✅ built | 2026-12-25 | §6, branch `fix/stay-signed-in`, no migration; 2,546 tests. Not released |
| 7. Password strength | 12 everywhere | ✅ built | 2026-12-25 | §7, same branch |
