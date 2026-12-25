# 073 — Test cases: all scheduled jobs in one nightly run

| # | Case | Where | Result |
|---|---|---|---|
| 1 | Every cron except the three XPay sweeps is at 04:00–04:04, Asia/Karachi | `jobs-schedule.test.ts` | ✅ |
| 2 | XPay checks run at 04:00 Pakistan time only, whatever the server's zone; none of the other 23 hours | `xpay-sweep-gate.test.ts` | ✅ |
| 3 | XPay checks: once after a start, on every tick while there is work | both | ✅ |
| 4 | Full suite | | ✅ 2,586 |
| 5 | Neon starts once in a quiet night | Neon, after the release | ⬜ owner |
