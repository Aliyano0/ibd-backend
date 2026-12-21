# 049 — `/metrics` scrape must not keep the Neon compute awake

**Status**: ✅ **Phase 1 (scrape) and Phase 2 (cron jobs) implemented 2026-10-20** (uncommitted, not deployed)
**Docs:** [test cases](./049-metrics-scrape-neon-autosuspend-TEST-CASES.md)
**Related:** [042](./042-observability-infrastructure.md) (Grafana Cloud scrape), [043](./043-monitoring-expansion.md) §6 (business gauges), `monitoring/CLOUD-MIGRATION.md`

## 1. Symptom
After the Grafana Cloud Metrics Endpoint was connected, the Neon compute stopped suspending and the free-plan compute-hour quota climbed past 85%.

## 2. Root cause
Four gauges are *derived on scrape* — their `collect()` runs a Prisma query on **every** scrape:

| Gauge | Query |
|---|---|
| `xpay_pending_older_than_2h` | `payment.count` |
| `xpay_webhook_dead_letter_backlog` | `processedWebhookEvent.count` |
| `ibd_inventory_out_of_stock` | `product.count` |
| `ibd_inventory_low_stock` | raw `COUNT(*)` on `products` |

Grafana scrapes every 60 s. Neon free-plan compute suspends after **5 minutes** without a query and that window cannot be changed on the free plan. A query every 60 s means it never suspends: 24 h/day of compute for a service that has traffic a few hours a day.

The design was deliberate (§13 of spec 041: a standing condition is true precisely when nothing is happening, so it cannot be a pushed gauge) and was correct for the local Prometheus stack, where the database was always awake. It stopped being safe when the scrape moved to a 60 s cloud poller against a scale-to-zero database.

## 3. Fix (Phase 1)
Keep derived gauges, stop them from *causing* database activity.

- `src/utils/db-activity.ts` — records when the app last used the database for real work. `markDbActivity()` is attached to the pg pool's `acquire` event (`src/config/database.ts`); `withoutDbActivity()` wraps monitoring queries so they are not counted (otherwise a refresh would mark the database hot and justify the next refresh forever).
- `src/utils/metrics.ts` — `dbGauge()` replaces the four hand-written gauges. It serves a cached value and refreshes only when:
  1. nothing is cached yet (first scrape of the process), **or**
  2. the database was used within the last **45 s** *and* the cache is ≥ 60 s old — the database is awake anyway, so the query is free (it extends Neon's idle timer by < 45 s), **or**
  3. the cache is older than **2 h** (`METRICS_DB_GAUGE_MAX_AGE_SECONDS`, default 7200) — a staleness bound so a quiet database is still re-checked.
- A failed refresh keeps the previous value instead of dropping the series (an absent series reads as healthy to a rule written `gauge > 0`).
- New gauge `ibd_db_gauges_age_seconds` — age of the stalest cached gauge. It is *expected* to be large when the shop is quiet.

### Why the cached value is trustworthy
These gauges only change when a row changes. Writes need the database awake, and a refresh is taken while it is awake, so the cache is current whenever it can have moved. The one time-driven case is `pending_older_than_2h` (a payment *becomes* old with no write); the 2 h bound caps that lag at the same order as the 2 h threshold itself, and the xpay reconcile jobs act on those rows independently.

### Cost
A fully idle database now wakes ~12×/day for the staleness refresh (≈ 1 compute-hour/day worst case) instead of 24 h/day. In practice jobs and traffic make the refresh free, so the floor is lower.

## 4. Operator notes
- Lowering `METRICS_DB_GAUGE_MAX_AGE_SECONDS` buys fresher gauges with compute hours; raising it does the reverse. Anything below 300 re-creates the original bug.
- Do **not** add a `collect()` that queries the database to any other metric without `dbGauge`.
- Grafana-side the scrape interval cannot be the fix: any interval under 5 minutes keeps the compute awake.
- Deploy: the Space needs the new build. The compute stays awake until then.

## 5. Phase 2 — the cron jobs also held the compute awake
### 5.1 Review of every scheduled job (`src/jobs/index.ts`)
| Job | Schedule | Opens with | Verdict |
|---|---|---|---|
| `xpay.reconcile-intents` | every 10 min | `xPayPaymentAttempt.findMany` | **Gated** (§5.2) |
| `xpay.replay-notifications` | every 15 min | `processedWebhookEvent.findMany` | **Gated** |
| `xpay.sweep-abandoned` | every 15 min | `order.findMany` (XPAY_ONLINE) | **Gated** |
| `abandoned-cart-email` | **every 3 h** (was hourly) | `draftOrder.findMany` | **Changed 2026-10-20 at the owner's request.** Drafts become eligible 6 h after their last edit, so an hourly poll mostly found nothing; the email now goes out 6–9 h after the last edit instead of 6–7 h. Runs at 00/03/06/… so 00/06/12/18 share a wake-up with the XPay idle checks. Alert `IBDAbandonedCartJobNotRunning` widened from 2 h to 6 h (two missed runs) — **re-import `alert-rules.yml` into Grafana Cloud** |
| `cleanup` | daily 02:00 | drafts + Cloudinary + XPay ledger retention | Kept — 1 wake-up/day |
| `xpay.reconcile-report` | daily 03:00 | several `findMany`, then an email | Kept — 1 wake-up/day. Left alone on purpose: spec 041 §12.7 treats the *absence* of this report as a signal (`xpay_reconcile_report_sent_total` absence rule) |
| `ops-digest` | daily 03:05 | env check first | No DB access while `OPS_DIGEST_ENABLED` is unset |

The three XPay sweeps together kept Neon awake **≈ 40 of every 60 minutes (≈ 67 %, ~16 h/day)** — queries at minutes {0, 10, 15, 20, 30, 40, 45, 50}, each holding the compute 5 minutes — and returned "nothing to do" every time while XPay is not live.

### 5.2 Why not just follow `XPAY_ENABLED`
`XPAY_ENABLED=false` is the **kill switch** (spec 044 §7) and is already `false` on the Space, yet the schedule ignored it. Making the sweeps follow it would be wrong after go-live: a rollback via the kill switch happens precisely when real payments may be in flight, and those are the ones only a sweep repairs. So the sweeps ask "could there be XPay work?", not "is XPay on?".

### 5.3 The gate (`src/utils/xpay-work.ts`)
`gateXPaySweep()` wraps each sweep. A tick runs the sweep when **any** of:
1. it is the first tick of this process (every restart re-checks the database — this is what makes a rollback + restart safe);
2. XPay work was signalled within the last `XPAY_ORDER_ABANDON_HOURS + 1` h (default 7 h) — the longest an order can wait before the abandoned-order sweep is what closes it;
3. it is an idle check: minute 0 of hour 0/6/12/18 (server time). The abandoned-cart job runs at :00 every 3 h too, so the check shares its wake-up.

`markXPayWork()` is called when XPay work is **created** — an `XPAY_ONLINE` order is placed (stock is held), an intent is attempted (success or failure), a webhook is ingested — and when a sweep **finds rows**, so a backlog, an open breaker or an unverifiable order keeps the fast 10/15-minute schedule until it drains.

A missed signal degrades to a ≤ 6 h delay, never to lost money: the sweeps themselves are unchanged, and are idempotent.

### 5.4 Monitoring behaviour
The cron still fires on schedule and a skipped tick **returns normally**, so `ibd_job_last_success_timestamp_seconds` keeps updating and the `IBDXPay*JobNotRunning` alerts still mean "the schedule stopped". The gate sits inside `withJobMetrics`. No alert rule changed.

### 5.5 Expected result (XPay not live)
Idle XPay DB use drops from ~16 h/day to the shared :00 wake-ups. Remaining compute is the 3-hourly abandoned-cart job (~40 min/day), cleanup/report, the scrape's free-riding refreshes, and real traffic — roughly 4–5 % of the day ≈ 10 CU-hours/month at 0.25 CU against a 100 CU-hour free quota.

### 5.7 Correction (2026-12-21)
The gate was wired inside the cron callbacks and never skipped a tick, so the result in §5.5 was not reached. Fixed in
[070](./070-neon-idle-again.md).

### 5.6 Go-live
Nothing to flip. When XPay goes live, the first order placed with `XPAY_ONLINE` starts the 10/15-minute cadence and it stays until traffic stops for 7 h.
