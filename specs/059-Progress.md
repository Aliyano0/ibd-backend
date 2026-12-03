# 059 — Progress: full-app test campaign

Spec: [059-full-app-test-campaign.md](./059-full-app-test-campaign.md) · Storefront half: `ibd-frontend/specs/056-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Commit pending work | 057/054 on `feat/timed-discounts` | ✅ done | 2026-12-03 | Builds green, committed `eb1b16c` (BE) / `95716bc` (FE), not pushed |
| 1. Unit + integration + gates | Both repos | ✅ done | 2026-12-03 | BE 107 suites / 2,092 tests, FE 64 files / 781 tests, coverage recorded, audits |
| 2. Smoke | Routes + API | ✅ done | 2026-12-03 | 39/39 |
| 3. Contract | API answers vs storefront types; shared signing; cache call | ✅ done | 2026-12-03 | F-01 found, D-07 recorded |
| 4. End-to-end | Real browser, 3 widths, enforce mode | ✅ done | 2026-12-03 | Closes the pending browser checks of FE 052 and FE 053 |
| 5. Load + performance | Throughput, race, memory, Web Vitals | ✅ done | 2026-12-03 | F-02 found (OOM crash proven on old code) |
| 6. Security | API + browser | ✅ done | 2026-12-03 | F-03, F-04 found; D-03, D-04 recorded |
| 7. Chaos | DB pause, crash, API down, retries, prod-mode errors | ✅ done | 2026-12-03 | D-02 recorded |
| 8. Fixes | F-01 to F-07 | ✅ done | 2026-12-03 | BE 109 suites / 2,100 tests, FE 66 files / 796 tests, lint/format/typecheck/build green, each fix re-verified live |
| 9. Owner decisions | D-01, D-02, D-04, D-05–D-08 | ✅ done | 2026-12-03 | Spec §5.1. Verified locally only (no staging) |
| 10. D-03 account-discovery policy | Register, resend-verification, reset cap | ⬜ open | 2026-12-03 | Owner: open, almost all customers use guest checkout. Recommended policy and work in spec §5.2 |
