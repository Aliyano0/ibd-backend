# Test cases — `/metrics` scrape vs Neon autosuspend (spec 049)

## Automated — all passing
| # | Case | File |
|---|---|---|
| A1 | First scrape queries once and serves the value | `tests/unit/metrics-db-wake.test.ts` |
| A2 | 30 consecutive 60 s scrapes while the database is idle issue **zero** queries | same |
| A3 | Scrape right after real database use (`markDbActivity`) refreshes the cache | same |
| A4 | A refresh is not counted as activity — the next idle scrape does not refresh again | same |
| A5 | A quiet database is re-checked once the 2 h staleness bound passes | same |
| A6 | A failed refresh keeps the last good value (series not dropped) | same |
| A7 | `ibd_db_gauges_age_seconds` reports the cache age | same |
| A8 | First tick after boot runs the sweep | `tests/unit/xpay-sweep-gate.test.ts` |
| A9 | Quiet ticks are skipped (no database access) | same |
| A10 | After `markXPayWork()` every tick runs, for the whole 7 h window | same |
| A11 | Skipping resumes once the window after the last activity has passed | same |
| A12 | Idle checks run at 00/06/12/18 :00 only | same |
| A13 | The gate adds no failure handling of its own (a rejecting sweep rejects) | same |
| A14 | Gauge names/TYPE lines unchanged (alert rules keep matching); endpoint auth behaviour unchanged | `tests/unit/metrics.test.ts`, `tests/unit/observability-043.test.ts` |

## Manual — after deploying to the Space
| # | Steps | Expected |
|---|---|---|
| M1 | Neon console → Monitoring → compute active time, 24 h after deploy | Compute shows suspended periods; no 24 h plateau |
| M2 | Grafana Explore: `ibd_db_gauges_age_seconds` | Grows while the shop is quiet; resets after traffic or the 2 h bound |
| M3 | Grafana Explore: `xpay_pending_older_than_2h`, `ibd_inventory_low_stock` | Series present and non-empty; alert rules still evaluate |
| M4 | Mark a product out of stock via admin, wait ≤ 1 scrape | `ibd_inventory_out_of_stock` updates (the write wakes the DB, so the next hot scrape refreshes) |
| M5 | Deploy, leave XPay unused for a day; Neon console → compute active time | Roughly ≤ 10 % of the day instead of 100 % |
| M6 | Grafana: `ibd_job_last_success_timestamp_seconds{task=~"xpay.*"}` | Keeps updating on the 10/15-minute cadence even though ticks are skipped; no `IBDXPay*JobNotRunning` alert |
| M7 | After go-live: place an XPay order in sandbox, then watch logs | `[XPayReconcile]` sweep log lines appear every 10/15 minutes while it is pending; ticks skip again 7 h after the last activity |
