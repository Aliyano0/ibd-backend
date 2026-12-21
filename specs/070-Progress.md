# 070 — Progress: the database must be able to sleep

Spec: [070-neon-idle-again.md](./070-neon-idle-again.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 1. Find the cause | Production statistics, read-only | ✅ done | 2026-12-21 | Compute started at 17:30:00 by the XPay sweeps while the storefront was offline |
| 2. Job gates | Built once | ✅ built | 2026-12-21 | New wiring test fails on the old code |
| 3. Public cache | 1 hour → 1 day | ✅ built | 2026-12-21 | |
| 4. Release | Push, CI, deploy | ⬜ owner | | **Before the Singapore move** (spec 060), or the new project loses its hours the same way |
| 5. Watch Neon | A day of the compute graph | ⬜ | | §6 |
