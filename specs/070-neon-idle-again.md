# 070 — The database must be able to sleep: XPay job gate and longer public cache

**Status:** built and tested 2026-12-21 on branch `fix/neon-idle-jobs-and-cache`; not pushed, not deployed.
[Progress](./070-Progress.md) · [Test cases](./070-neon-idle-again-TEST-CASES.md) · Continues specs
[049](./049-metrics-scrape-neon-autosuspend.md) and [050](./050-public-catalogue-cache.md). Storefront half:
`ibd-frontend/specs/072-server-work-per-visit.md`.

## 1. Problem

The owner saw Neon awake about 22 hours a day; the free plan's 100 compute-hours were gone in half a month.

## 2. Evidence (production, read-only, 2026-12-21)

The storefront was offline that day (Vercel 402), so no page was being rendered. The database still started at exactly
17:30:00 UTC, and the tables read in that second were `xpay_payment_attempts`, `orders` and `processed_webhook_events`:
the three XPay sweeps. Production has no XPay attempts, events or payments.

## 3. Causes

**The gate never closed.** Spec 049 §5.3 wrapped each sweep in `gateXPaySweep()`, which skips a tick when there is no
XPay work. It remembers that it has already run since boot. `src/jobs/index.ts` called it **inside** the cron callback, so
every tick built a new gate, every tick was "the first since boot", and every tick queried. The gate's own tests passed;
nothing tested the wiring. The sweeps run at minutes 0, 10, 15, 20, 30, 40, 45 and 50 and each query keeps Neon up for
5 minutes: about 40 minutes of every hour, 16 hours a day, **about 120 compute-hours a month at 0.25 CU**, more than the
free plan by itself (worked out from the schedule, not read from Neon's bill).

**The public cache expired hourly.** Every page and filter in use went back to the database once an hour.

## 4. Changes

| File | Change |
|---|---|
| `src/jobs/index.ts` | The three gates are built once, when the jobs are registered |
| `src/utils/public-cache.ts` | `PUBLIC_CACHE_TTL_SECONDS` 3,600 → 86,400 |
| `tests/unit/jobs-schedule.test.ts` | New: runs the callbacks really given to node-cron |

No API answer, database or setting changes.

## 5. What a day-long cache means

- Freshness does not come from the timer. Every write through the API clears the cache, and so do the start and end of a
  timed deal and the stock put back by the XPay sweep.
- A change made **directly in the database** (Prisma Studio, SQL) can now stay hidden for a day instead of an hour. Save
  anything in the admin screens, or restart the API, to show it at once.
- The "NEW" badge (15 days) can stay up to a day too long.

## 6. After the release

In Neon, the compute should be idle for most of any hour without visitors. What still wakes it: the abandoned-cart job
every 3 hours, the XPay idle check every 6, the daily jobs, orders, sign-ins, admin work, and pages not seen since the last
write. If it stays up, read `pg_postmaster_start_time()` and `last_seq_scan` / `last_idx_scan` in `pg_stat_user_tables`:
that is how the cause was found here.
