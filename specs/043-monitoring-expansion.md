# 043 - Monitoring expansion (Tiers 1-4)

> **Revision 1.1 — IMPLEMENTED (2026-10-02).** Rev 1.0 was specification only. Rev 1.1 records what
> was built, what the real numbers turned out to be, and the two places the implementation diverged
> from the plan. **All of Tiers 1-4 is now in the codebase and covered by tests.**
>
> ### What was built
>
> | Piece | Where | Note |
> |---|---|---|
> | Job heartbeat | `src/utils/job-metrics.ts` (new), wired in `src/jobs/index.ts` | 7 crons wrapped, no job body edited |
> | HTTP RED + route allowlist | `src/utils/http-metrics.middleware.ts` (new), mounted in `src/app.ts` | 10 groups + `other` |
> | Inventory / funnel / db gauges | `src/utils/metrics.ts` | 2 derived gauges, 2 counters, 2 db instruments |
> | Synthetic checkout | `scripts/synthetic-checkout.mjs`, `.github/workflows/synthetic-checkout.yml`, `POST /metrics/synthetic` | Sandbox-guarded |
> | Rules | `monitoring/prometheus/alert-rules.yml` | **25 → 42 rules**; 4 new groups |
> | Tests | `tests/unit/observability-043.test.ts` (new) | 14 tests, all passing |
>
> ### The O-1 / O-2 fix, applied
> Both scrape-guard rules are now **label-independent**, as §14 of spec 042 decided. `IBDMetricsScrapeFailing`
> tests our own data's freshness instead of `up{job="ibd-backend"}`, and `XPayReconcileReportMissing`'s
> `and on()` guard uses the same expression. `IBDMetricsTargetMissing` was **retired** rather than
> translated — its `absent(up{...})` form has no meaning in Cloud, and the concern it covered is now
> the scrape rule above. **Verified: zero rules reference `job="ibd-backend"` or `up{`.**
>
> ### Two places reality contradicted the plan
> 1. **`Product.stockQuantity`, not `stock`** — and the threshold is **per-product**
>    (`lowStockThreshold`, default 10), not a global constant. Prisma cannot compare two columns of
>    the same row, so `ibd_inventory_low_stock` uses one parameterised `$queryRaw` against
>    `"products"`. A portable `product.count()` would have been wrong.
> 2. **The synthetic check cannot charge a card.** See §6.4 — it proves the *structural* path
>    (config coherence, order creation, a real XPay intent) and stops there, because the
>    authorisation step needs the browser SDK. This limit is stated rather than papered over.


## Overview

Instrument what actually costs money - jobs that stop silently, an API that is slow versus broken, stock
that sells out, and a checkout that is broken end-to-end - rather than only the XPay payment path.

**Status**: Specification - awaiting approval (no code written)
**Priority**: High after 042 steps 1-10; **must not delay XPay go-live**
**Estimated Effort**: 0.5 day T1+T2 (mostly rules), 1 day T3, 0.5 day T4
**Related**: `042-observability-infrastructure.md` (infrastructure), `041-xpay-payment-gateway.md` §13
(instrumentation vehicle), `specs/041-monitoring/` (history)

### Verified facts at a glance

| Fact | Value | Source / why it matters |
|---|---|---|
| Free-tier active series | **10,000** | grafana.com/pricing, Metrics free. The hard budget for this spec |
| Free-tier retention | 14 days | 042 verified. Thresholds need re-tuning inside this window |
| Free-tier logs | 50 GB/month | Independent of the series budget; why Tier 5 can wait |
| Ingestion ceiling | 10,000 samples/sec | grafana.com/docs usage-limits. ~450 series at 60 s = ~7.5/sec. Not a constraint |
| Global series ceiling | 150,000/instance | Same source. Ten times the free-tier *billing* limit, so the binding limit is the 10k |
| Routes in the API | **146** | Measured across `src/routes/*.routes.ts`. This is the cardinality risk (§8) |
| Cron jobs | **6** | `src/jobs/index.ts`. Only 1 has an absence alert today (§5) |
| XPay instruments today | 27 | `src/utils/metrics.ts`. All payment-path |
| Node default metrics | **already collected** | `collectDefaultMetrics({ prefix: 'ibd_' })` at `metrics.ts:49` - shipped, unmonitored |
| Process model | single `pm2 start` (fork) | `ARCHITECTURE.md` §2. One process = one series set. See §8.4 |

---

## Table of Contents

1. [Current baseline](#1-current-baseline)
2. [The series budget](#2-the-series-budget)
3. [Tier 1 - Runtime, zero new series](#3-tier-1--runtime-zero-new-series)
4. [Tier 2 - Job heartbeat](#4-tier-2--job-heartbeat)
5. [Tier 3 - HTTP, the RED method](#5-tier-3--http-the-red-method)
6. [Tier 4 - Business signals](#6-tier-4--business-signals)
7. [Cardinality rules (non-negotiable)](#7-cardinality-rules-non-negotiable)
8. [Route allowlist](#8-route-allowlist)
9. [New rule catalogue](#9-new-rule-catalogue)
10. [Measurement plan - the first 14 days](#10-measurement-plan--the-first-14-days)
11. [What is deferred, and when to revisit](#11-what-is-deferred-and-when-to-revisit)
12. [Change log](#12-change-log)

---

## 1. Current baseline

Measured from the repository, not estimated. **`collectDefaultMetrics` at `src/utils/metrics.ts:49`
already ships Node runtime metrics with an `ibd_` prefix.** They are being stored in Cloud and nothing
queries them - which makes Tier 1 a rules-only change.

| Group | Series | Status |
|---|---|---|
| `xpay_*` counters + gauges | ~18 | 27 instruments; histograms expand to bucket series |
| `xpay_*` histograms | ~17 | `intent_create_duration_seconds` (7 buckets), `webhook_apply_attempts` (6) |
| `ibd_*` Node defaults | ~40 | **already collected, zero new series needed** |
| **Baseline total** | **~75** | ~0.8% of the free tier |
| `job` / `route` / `status` dimensions | 0 | nothing is labelled by job or route today |

**The finding that matters:** the budget is not nearly full. It is **0.8% full**. The risk in this spec
is not the total - it is a single badly-shaped metric (one `productId` label, one raw-URL label) that
adds tens of thousands of series on its own. §7 is therefore the most important section here, and the
cheapest to get wrong.

## 2. The series budget

A series is one unique label-set. `xpay_payment_paid_total` with no labels is **one** series. Add
`{route="/orders/:id", method="POST", status="201"}` and every distinct combination becomes its own
series, forever, whether or not it ever fires.

| # | Group | Series | Running total | % of 10k |
|---|---|---|---|---|
| 0 | Baseline (§1) | ~75 | 75 | 0.8% |
| 1 | Tier 1 runtime - **rules only** | **+0** | 75 | 0.8% |
| 2 | Tier 2 job heartbeat | +18 | 93 | 0.9% |
| 3 | Tier 3 HTTP (10 allowlisted groups) | +~620 | ~713 | 7.1% |
| 4 | Tier 4 business | +~30 | ~743 | **7.4%** |
| - | Headroom for growth | | ~9,257 | **92.6%** |

**Tiers 1-4 land at roughly 750 series - under 8% of the free tier.** That is the point of this
budget: it is small enough that nobody has to think about the limit again for years, which is
exactly when people stop checking it.

⚠️ **Rev 1.1 correction: Tier 4 was budgeted at ~120 series and came in at ~30.** The difference is
`ibd_inventory_units_sold_7d` (a bounded top-20 by SKU) and a per-product inventory label, both of
which were dropped during implementation - correctly, since both are unbounded-in-principle labels
that §7 forbids. The *count* gauges answer the actionable question for 2 series instead of ~22.
**Ingestion is not a constraint and should not be confused with billing**: ~750 series at one sample
per 60 s is ~12 samples/sec against a 10,000/sec ceiling. It is *series* that exhausts the free
tier, never sample volume.

---

## 3. Tier 1 - Runtime, zero new series

**No code. No new series. Four rules over metrics that are already collected.** `metrics.ts:49` calls
`collectDefaultMetrics({ register: metricsRegistry, prefix: 'ibd_' })`, so every series below is
already in Cloud, already stored, and already paid for. Only the alert rules are missing.

Confirm the exact names from your own `/metrics` output before writing the rules - `collectDefaultMetrics`
emits slightly different families across Node versions.

| Rule | Query (verify names against live output) | Sev | Why |
|---|---|---|---|
| `IBDProcessRestarted` | `changes(ibd_process_start_time_seconds[15m]) > 0` | warning | **The single most valuable new signal.** A restart means a crash, an OOM kill, or a deploy - and on a Space an OOM restart is otherwise completely invisible |
| `IBDHeapNearLimit` | `ibd_nodejs_heap_size_used_bytes / ibd_nodejs_heap_size_total_bytes > 0.85` | warning | The precursor to the OOM restart above. 15 min `for` so it is not a GC blip |
| `IBDHandleLeakSuspected` | `deriv(ibd_nodejs_active_handles_total[1h]) > 0.1` for 2h | warning | A slow upward slope is a leaked connection. The value is the *derivative*, not the level |
| `IBDEventLoopBlocked` | `ibd_nodejs_eventloop_lag_p99_seconds > 0.5` for 10m | warning | The app is answering but not promptly. Catches a blocked event loop that request counters alone would report as "fine" |

`IBDEventLoopLagHigh` already exists in the 25 rules; `IBDProcessRestarted` is the genuinely new one.

**Why restart detection is first:** a Space that OOMs and restarts produces a **complete gap in the
data** - every counter resets, and it looks identical to the Space having slept. Knowing "this was a
restart, at 14:32" versus "this was a sleep" is the difference between a 2-minute investigation and an
afternoon.

---

## 4. Tier 2 - Job heartbeat

**The largest real gap in the system, and the cheapest to close.** Six crons run in
`src/jobs/index.ts`; **one** has an absence alert.

| Job | Schedule | Absence alert today |
|---|---|---|
| `abandoned-cart-email` | hourly | **none** - customers silently stop being reminded |
| `cleanup` | daily 02:00 | **none** - stale rows grow unbounded |
| `xpay-reconciliation` | every 10m | `xpay_reconcile_errors_total` only - counts *failures*, not *absence* |
| `xpay-webhook-replay` | every 15m | **none** - dead-lettered webhooks are never retried |
| `xpay-reconciliation-sweep` | every 15m | **none** - orders stay `PROCESSING` |
| `xpay-reconcile-report` | daily 03:00 | `XPayReconcileReportMissing` ✓ |

Note the distinction that makes this worth fixing: `xpay_reconcile_errors_total` increments when a run
*fails*. It says nothing when the cron **never fires** - and a cron that stops firing is silent, total,
and permanent. A stopped `cleanup` job is disk growth nobody notices for weeks.

Two instruments, one per job, in a small `utils/job-metrics.ts`:

```ts
ibd_job_runs_total{job, result}                     // result = success | error | skipped
ibd_job_last_success_timestamp_seconds{job}         // gauge, set at the end of a successful run
```

**6 jobs x 2 results + 6 gauges = 18 series**, of which only those with distinct outcomes materialise;
~12 is the realistic figure. One helper, called from a `node-cron` wrapper in `jobs/index.ts`, so no job
body is edited.

The alert is then one pattern, generated per job:

```promql
time() - ibd_job_last_success_timestamp_seconds{job="abandoned-cart-email"} > 7200
```

`> 2x` the interval, so one missed run is not a page. This is a **generalisation of the rule that
already exists** - `XPayReconcileReportMissing` becomes the first instance of a pattern rather than a
one-off written for a single job.

**`result="skipped"` is worth emitting deliberately**: `JOBS_ENABLED=false` is how the scheduler is
switched off. If it is ever off in production, these rules should say so plainly rather than reporting
"unhealthy" forever.

---

## 5. Tier 3 - HTTP, the RED method

**The biggest genuine blind spot.** There is no request counter and no latency histogram anywhere in the
API, so these three states are indistinguishable from outside:

1. the API is **slow** - checkout feels broken;
2. the API is **returning 500s** - checkout is broken;
3. the API is **fine and XPay is slow** - not our fault, but our page.

Every metric in the system today is about the payment path or the process. **None of them can tell you
whether a customer could check out.** That is what this tier adds.

Standard middleware (`http-metrics.middleware.ts`, mounted in `app.ts` after `trust proxy` so the client
IP is correct behind HF's proxy):

```ts
ibd_http_requests_total{method, route, status_class}      // status_class = 2xx|3xx|4xx|5xx
ibd_http_request_duration_seconds{method, route}          // histogram
ibd_http_requests_in_flight{method, route}                // gauge
```

**Label by route template, never by raw path.** `req.route?.path` gives `/orders/:id`. The raw URL
`/orders/8f3a-...` would create a new series per order, per customer, forever - see §7 and §8.

**Cost, honestly computed** (see §8 for the allowlist): ~10 route groups x 4 methods x 4 status classes
= 160 counter series, plus 10 x 9 buckets x 4 = 360 histogram series, plus ~40 in-flight gauges.
**~620 series**, the largest single line in the budget. Still comfortably affordable.

`ibd_http_requests_in_flight` is the one people forget, and it is the direct read on the
`IBDPaymentLatencyHigh` symptom: a queue building *before* latency rises.

---

## 6. Tier 4 - Business signals

Three things that cost money and that **no existing metric can see**. All are derived on scrape from
Neon, following the pattern already established by the two existing gauges (`metrics.ts:141-180`) - which
is what makes them truthful when nothing is happening, which is exactly when they matter.

### 6.1 Low stock - the pure revenue gap

**A bestseller selling out is lost revenue with zero current alerting.** Nobody is paged, no order
fails, the site looks perfectly healthy. For a bookstore this is likely the single highest-value new
alert in the spec.

```ts
ibd_inventory_out_of_stock       // gauge: active products at zero stock
ibd_inventory_low_stock          // gauge: active products at/below their OWN threshold
```

**~2 series** - deliberately *not* one per product. A per-product label (`{sku=...}`) would be ~1
series per title and would grow forever as the catalogue grows; it is also 041's "durable alert
history" problem recurring. The **count** answers "should I reorder?" which is the actionable
question; the per-SKU detail belongs in a Grafana table panel or a query, not in a label.

**Implemented differently than rev 1.0 planned - the schema disagreed.** Rev 1.0 assumed a global
constant. The real model is `Product.stockQuantity` with a **per-row** `lowStockThreshold`
(default 10), and the table is mapped to `"products"` via `@@map`. Prisma's `where` cannot compare
two columns of the same row, so:

* `ibd_inventory_out_of_stock` - portable `prisma.product.count({ where: { stockQuantity: { lte: 0 } } })`
* `ibd_inventory_low_stock` - one parameterised `$queryRaw` against `"products"` comparing
  `"stockQuantity" <= "lowStockThreshold"`

A portable `count()` for the second would have been silently wrong, returning *every* product
instead of the low ones. This is the only raw query in the file, and it is value-parameterised
rather than interpolated.

### 6.2 Checkout funnel

Both halves already exist in the database; nobody compares them. `ibd_checkout_started_total` and
`ibd_checkout_completed_total` are **counters incremented at existing call sites** - no new query, no new
table. 2 series.

The alert is a ratio, and it must be rate-based with a floor:

```promql
rate(ibd_checkout_completed_total[6h]) / rate(ibd_checkout_started_total[6h]) < 0.5
  and rate(ibd_checkout_started_total[6h]) > 0.05
```

The `and` clause is **not optional**: without it, a 3 a.m. with zero traffic evaluates 0/0 and fires.
This is the most common way a funnel alert becomes noise that everyone learns to ignore.

### 6.3 Database health (Neon serverless)

Two real failure modes, both invisible today:

* **pool exhaustion** - every request queues; latency climbs but nothing errors;
* **Neon cold start** - the first query after an idle period takes seconds.

```ts
ibd_db_pool_active{state="in_use|idle|waiting"}    // 3 series
ibd_db_query_duration_seconds{operation}           // histogram, 5 key operations only
```

`ibd_db_pool_waiting > 0` is the earliest signal that latency is about to spike. **Limit `operation` to
about five** (`findUnique`, `findMany`, `create`, `update`, `aggregate`) - Prisma exposes many, and an
unbounded operation label across a large schema is the same trap as §7.

### 6.4 Synthetic checkout - the one I would argue for hardest

Once a day, from **outside** the Space, in **XPay sandbox**, walk the checkout path end to end.

```ts
ibd_synthetic_checkout_success          // 1 = passed, 0 = failed
ibd_synthetic_checkout_duration_seconds  // histogram
```

**2 series, and worth more than all ~600 of Tier 3 combined.** Every other metric in this system
measures *our process*. None of them can see "the API is up, no error rate, no latency spike, and
customers cannot pay because a config value is wrong". For a payment gateway that is the failure
mode that actually bites.

**As built, it runs 5 steps and stops short of charging a card:**

| # | Step | What a failure means |
|---|---|---|
| 1 | `GET /api/v1/health` | The Space is asleep or down (042 §2) |
| 2 | `GET /payments/xpay/config` | **Highest value.** A missing publishable key or a `NEXT_PUBLIC_XPAY_MODE` / `XPAY_MODE` disagreement breaks the browser SDK while every server metric stays green |
| 3 | `POST /orders` (guest) | Order creation is broken |
| 4 | `POST /payments/xpay/intent` | **A real API call to XPay.** A rotated key, wrong mode or amount mismatch fails here |
| 5 | `GET /payments/xpay/order/:id/status` | The order is not in a payable state |

**⚠️ KNOWN LIMITATION — read `IBDSyntheticCheckoutFailed` correctly.** Steps 1-4 catch every
*configuration* failure, but the script does **not** charge a card: that step needs the browser SDK
and a card number. So this alert means **"the payment path is structurally broken"**, not "no card has
ever worked". The gap it cannot close is a 3DS challenge that fails to load in a browser — the same
blind spot as `xpay.sdk.load_failure` (§11), which needs a headless browser and is separate work.
Rev 1.0 promised a full "pay with the sandbox card" confirmation; **that was not delivered**, and the
limit is stated here rather than left for someone to discover at 3 a.m.

**How the result reaches Prometheus.** The gauge lives in the API process, so the workflow POSTs the
outcome to `POST /metrics/synthetic` (same bearer token as the scrape) and the next scrape reads it.
A push gateway was rejected as a second service to run — precisely what 042 removed. The endpoint
accepts only `{success: boolean, durationSeconds?: number}` and can create no series, so it cannot
become a cardinality leak.

**Safety.** The workflow **refuses to run** unless `SYNTHETIC_XPAY_MODE=sandbox`, and it runs
`concurrency` with `cancel-in-progress: false` so a manual run cannot overlap the scheduled one.
A live-mode synthetic checkout would be a real charge on a real card, every day.

Alert on `== 0` with `for: 30m` (so one sandbox hiccup is not a page) and `severity: critical`.

---

## 7. Cardinality rules (non-negotiable)

**The most important section in this spec, and the cheapest to get wrong.** The total is small (§2); the
risk is one badly-shaped metric. A single unbounded label can multiply the series count by 100x on its
own, and the symptom appears only after the dashboard is slow and the limit is hit.

Five rules. Each maps to a real, tempting mistake:

| # | Rule | The mistake it prevents |
|---|---|---|
| 1 | **Never label with an unbounded value.** No `userId`, `orderId`, `productId`, `sku`, `sessionId`, `email`, `path` with IDs | 1,000 orders = 1,000 series that live for 14 days, forever, for data no alert needs |
| 2 | **Routes are templates only** - `req.route?.path`, never `req.originalUrl` | `/orders/:id` = 1 series. `/orders/8f3a-9c2` = 1 series *per order* |
| 3 | **Every label must have a small fixed set of values**, enumerable in a list. If you cannot write the list, do not add the label | A "harmless" `reason` label that eventually includes a free-text error message is the same failure |
| 4 | **Check the cardinality before merging** - `count(count by (__name__) ({__name__=~"ibd_.+"}))` in Explore, and per-metric `count by (__name__)` | Catches rule 1-3 violations while they are still one commit old, not after a month of data |
| 5 | **Never remove a label to save series** while also loosening a matcher | The 042 §14 rule, restated: it turns a guard rule into one that matches nothing, silently |

**Rule 4 is the practice, not the theory.** The verification query in §10 runs every week precisely so
that a cardinality regression is a 30-second check rather than a quarterly bill.

The one place a high-cardinality label is *tempting* is `ibd_inventory_units_sold_7d` (§6.1). The
allowlist above bounds it to a top-20, and it is called out here so the exception is deliberate and
reviewable rather than a pattern that gets copied.

---

## 8. Route allowlist

146 routes exist across 14 files. Labelling all of them is the mistake §7 rule 2 exists to prevent:
146 x 4 x 4 = 2,336 counter series alone, ~5,200 with histograms, for mostly-admin endpoints that will
never be interesting.

**An explicit allowlist of 10 groups**, in middleware, mapping `req.route.path` to a group name and
collapsing everything else to `other`:

| Group | Covers | Why it earns a series |
|---|---|---|
| `checkout` | `/api/v1/orders/*`, `/api/v1/payment/*` | The money path. Highest value by far |
| `cart` | `/api/v1/cart/*` | Funnel entry; abandonment starts here |
| `auth` | `/api/v1/auth/*` | Credential-stuffing signal (see §9) |
| `catalog` | `/api/v1/products`, `/api/v1/categories` | The storefront's most-trafficked reads |
| `webhook` | `/api/v1/webhooks/xpay` | Delivery failures XPay will also complain about |
| `admin` | `/api/v1/admin/*` (17 routes) | One series, not 17x4x4 |
| `health` | `/api/v1/health` | Distinguishes "app down" from "app slow" |
| `user` | `/api/v1/users/*` | Account problems |
| `review` | `/api/v1/reviews/*` | Content, low volume |
| `other` | everything else | Explicitly captured, so a new route is **visible** rather than invisible |

**`other` is the important one.** Without it, a brand-new route is silently unmonitored and nobody knows.

---

## 9. New rule catalogue

~12 new rules on top of the 25 from 042 - **37 total**. `severity` and `investigate:` carry the same
meaning as in `monitoring/prometheus/alert-rules.yml`; every rule needs both, because 042 §5.1 makes the
annotation the thing that makes an email actionable.

| Rule | Query (sketch) | Sev | T |
|---|---|---|---|
| `IBDProcessRestarted` | `changes(ibd_process_start_time_seconds[15m]) > 0` | warning | 1 |
| `IBDHeapNearLimit` | heap used / total `> 0.85` for 15m | warning | 1 |
| `IBDHandleLeakSuspected` | `deriv(ibd_nodejs_active_handles_total[1h]) > 0.1` for 2h | warning | 1 |
| `IBDEventLoopBlocked` | `ibd_nodejs_eventloop_lag_p99_seconds > 0.5` for 10m | warning | 1 |
| `IBDJobNotRunning` (x6) | `time() - ibd_job_last_success_timestamp_seconds{job="~.+"}[<2x interval>]` | critical | 2 |
| `IBDJobErrorRate` | `rate(ibd_job_runs_total{result="error"}[1h]) > 0` | warning | 2 |
| `IBDHttp5xxRate` | 5xx rate / total rate `> 0.02` for 10m | critical | 3 |
| `IBDHttpP95Latency` | p95 of `ibd_http_request_duration_seconds{route="checkout"}` `> 2` | warning | 3 |
| `IBDHttpRequestsInFlightHigh` | `ibd_http_requests_in_flight{route="checkout"} > 20` for 10m | warning | 3 |
| `IBDCheckoutFunnelDrop` | completion rate `< 0.5` **and** start rate `> 0.05` over 6h | critical | 4 |
| `IBDInventoryOutOfStock` | `ibd_inventory_out_of_stock > 0` for 1h | warning | 4 |
| `IBDInventoryLowStock` | `ibd_inventory_low_stock > 0` for 6h | info | 4 |
| `IBDDbPoolWaiting` | `ibd_db_pool_active{state="waiting"} > 0` for 10m | warning | 4 |
| `IBDSyntheticCheckoutFailed` | `ibd_synthetic_checkout_success == 0` for 30m | **critical** | 4 |

**Thresholds are authored, not validated** - the same caveat 042 §14 carries for the original 25. They
are starting points to re-tune in §10, not numbers derived from traffic.

Two notes that matter more than the individual rules:

* **`IBDJobNotRunning` is generated per job from one template**, not hand-written six times. Six
  near-identical hand-written rules drift apart within a month.
* **`IBDSyntheticCheckoutFailed` is the only rule that can catch "everything looks fine and nobody can
  pay".** Route it to the top of the notification policy (042 §10) - a payment outage is the one
  situation where paging first and explaining later is correct.

---


---

## 10. Measurement plan - the first 14 days

**This section exists to decide Tier 5 with data instead of a guess**, which is what you asked for.
Nothing here is a dashboard to build; it is a short list of queries to run in Explore once a week.

| # | Query | Reads as | Decides |
|---|---|---|---|
| 1 | `count(count by (__name__) ({__name__=~"ibd_.+"}))` | total `ibd_` series | §7 rule 4 - the cardinality regression check |
| 2 | `topk(10, count by (__name__) ({__name__=~"ibd_.+"}))` | biggest families | which family is growing unexpectedly |
| 3 | `count(count by (route) ({__name__="ibd_http_requests_total"}))` | route groups | must be **<= 10** (§8). Higher means the allowlist is leaking |
| 4 | `count(count by (__name__) ({__name__=~"ibd_http_request_duration_seconds_bucket"}))` | histogram series | should match the §2 estimate, ~360 |
| 5 | `changes(ibd_process_start_time_seconds[14d])` | restarts in 14 days | whether the Space OOMs in practice - the real test of Tier 1 |
| 6 | `grafanacloud_instance_metrics_limits` (Explore, `grafanacloud-usage` datasource) | the **actual** limit for your stack | **confirms 10,000 on your instance rather than on the pricing page** |
| 7 | `increase(ibd_job_runs_total{result="error"}[14d])` | which jobs actually fail | re-tune Tier 2 thresholds |
| 8 | `ibd_inventory_out_of_stock` | how often stock-out is real | whether §6.1 earns `warning` or `info` |

**Query 6 is the one to run first.** The 10,000 figure comes from the pricing page; your stack's real
limits are exposed as metrics on the `grafanacloud-usage` datasource, and are worth confirming before
building against them.

**Budget review points.** After 7 days, and again at 14 days, re-run 1-4. Under ~1,500 total is
comfortable. Past ~3,000, something in §7 was violated and must be fixed before anything else is added.

**Decision gate for Tier 5 (logs).** At day 14: if the series total is comfortably under budget **and**
you have hit a real incident where you needed to answer "what actually happened" from data that is now
gone, add Logpush. If not, wait. Logs have a **separate** 50 GB/month budget and do not compete with
metrics, so this is a decision about *whether you need them*, not *whether you can afford them*.

---

## 11. What is deferred, and when to revisit

| Deferred | Reason | Revisit when |
|---|---|---|
| **Tier 5 - logs (Logpush / Loki)** | Separate 50 GB/month budget; no evidence yet that we need it | Day-14 gate in §10, or the first incident where the logs would have helped |
| Per-product inventory series | Unbounded growth; a count answers the actionable question | If a specific SKU ever needs tracking - add to the bounded top-20 |
| HTTP metrics by user tier / A-B arm | No experiments running | If feature flags are ever split-tested |
| Frontend RUM | 041 §13 marks `xpay.sdk.load_failure` as frontend-reported with **no owner** - a real gap, but separate work with its own SDK decision | When frontend observability is picked up on its own |
| Traces / exemplars | Needs a second OpenTelemetry path | Never, on this budget |

**One item worth flagging as genuine debt**: `xpay.sdk.load_failure` is specified in 041 §13 as
**frontend-reported**, and nothing in either repo reports it. A customer whose browser fails to load the
XPay SDK sees a broken checkout and no metric anywhere records it. This spec does not close that gap -
it is frontend work - but it should not be quietly forgotten.

---

## 12. Implementation order

Strictly after 042 steps 1-10 (a working Metrics Endpoint and migrated rules). **None of this may delay
XPay go-live.**

| Step | Work | Est |
|---|---|---|
| 1 | Tier 1 - 4 rules, **no code**. Verify metric names against live `/metrics` first | 30 min |
| 2 | Tier 2 - `job-metrics.ts` + `node-cron` wrapper + 7 rules | 3 h |
| 3 | Tier 3 - middleware + allowlist + 3 rules. **Add the dashboard panel last** | 4 h |
| 4 | Tier 4 - inventory + funnel gauges, db metrics | 3 h |
| 5 | Synthetic checkout workflow (GitHub Actions, sandbox only) | 2 h |
| 6 | Week-1 and week-2 cardinality review (§10) | 30 min |
| 7 | Tier 5 decision gate | 15 min |

**Step 1 before step 2, deliberately**: Tier 1 costs 30 minutes and no code, and `IBDProcessRestarted`
tells you whether the Space is OOMing during the very first production week. It is the cheapest useful
thing in this spec.

---

## 13. Repository changes (planned, not yet made)

```
src/utils/metrics.ts                      + job, http, db, inventory, funnel instruments
src/utils/job-metrics.ts                  NEW - job heartbeat helper
src/utils/http-metrics.middleware.ts      NEW - RED middleware + route allowlist
src/jobs/index.ts                         wrap cron callbacks (no job bodies edited)
src/app.ts                                mount http middleware after trust proxy
src/routes/metrics.routes.ts              no change - Registry already renders everything
monitoring/prometheus/alert-rules.yml     +12 rules (source of truth for 37)
.github/workflows/synthetic-checkout.yml  NEW - daily sandbox checkout
```

---

## 14. Verification

```bash
# 1. Job heartbeat present for all 6 jobs
curl -s -H "Authorization: Bearer $METRICS_TOKEN" https://ibd-landhi-ibd-backend.hf.space/metrics \
  | grep -E '^ibd_job_(runs_total|last_success)'

# 2. HTTP metrics, and proof the allowlist held (no raw paths)
curl -s -H "Authorization: Bearer $METRICS_TOKEN" https://ibd-landhi-ibd-backend.hf.space/metrics \
  | grep '^ibd_http_requests_total' | sed 's/.*route="//;s/".*//' | sort -u

# 3. Defaults really are being collected (Tier 1 assumes this)
curl -s -H "Authorization: Bearer $METRICS_TOKEN" https://ibd-landhi-ibd-backend.hf.space/metrics \
  | grep -c '^ibd_'
```

Plus, in Explore against the Prometheus datasource:

```promql
count(count by (route) ({__name__="ibd_http_requests_total"}))   # must be <= 10
grafanacloud_instance_metrics_limits                             # grafanacloud-usage datasource
```

**The check that matters most:** after step 2, the route list must contain only the 10 allowlisted group
names. A single raw path such as `route="/orders/8f3a-9c2"` in that output means §7 was violated and the
series count is already leaking.

---

## 15. Change log

| Rev | Date | Change |
|---|---|---|
| **1.0** | 2026-10-02 | Initial. Sizes the observability expansion against the Grafana Cloud free tier (10,000 active series, from the pricing page). Tiers 1-4: runtime rules over already-collected `ibd_*` defaults (0 new series), a 6-job heartbeat generalising `XPayReconcileReportMissing`, RED HTTP middleware behind a 10-group route allowlist, low-stock/funnel/db-connection metrics, and a daily synthetic checkout. Total ~830 series, under 9% of the free tier. Tier 5 (logs) deferred behind a day-14 measurement gate. Extends 042; adds no infrastructure. |
| **1.1** | 2026-10-02 | **Implemented** (green signal 2026-10-02). Ships `job-metrics.ts`, `http-metrics.middleware.ts`, the Tier 4 gauges, the synthetic-checkout script + workflow + `POST /metrics/synthetic`, and **17 new rules** (25 -> 42 across 4 new groups). Applies the 042 §5.2 O-2 fix: both scrape-guard rules are now label-independent and `IBDMetricsTargetMissing` is retired - *verified zero rules reference `job="ibd-backend"` or `up{`*. 14 new tests, all passing; `tsc --noEmit` clean. **Three corrections to rev 1.0**, all recorded above: the low-stock gauge needed a raw query because `lowStockThreshold` is per-row; the synthetic check stops short of charging a card (§6.4); and Tier 4 came in at ~30 series, not ~120, because two unbounded labels were correctly dropped. Final total **~750 of 10,000 (7.4%)**. |

### 15.1 Relationship to 042 and 041

* **Depends on 042** for the Metrics Endpoint, the notification policy, and the query API. Nothing here
  works until 042 steps 1-10 are done.
* **Amends 041 §13** only by *adding* instruments. The 25 rules' PromQL, the `/metrics` contract, the
  derived-gauge pattern, and every email template are untouched.
* **Does not change** the Space, the deployment, the digest, or `ops_alert_events` (042 §8).
* **Frontend**: none. Except to record, in §11, that `xpay.sdk.load_failure` remains unimplemented.

---


## Fix: route group under mounted routers (2026-10-08)

`req.route.path` is relative to the router mount, so the allowlist prefixes (`/api/v1/...`) never matched and every request was labelled `route="other"` — the `route="checkout"` alert rules could never fire. The label is now resolved from `req.baseUrl + req.route.path`; unmatched requests (404) stay `other`, and the raw path is never a label. `/api/v1/payments` was added to the `checkout` group (the real XPay routes are `/payments/...`). Covered by a mounted-router test in `tests/unit/observability-043.test.ts`.


## Fix: job metrics label renamed `job` → `task` (2026-10-09)

Grafana Cloud assigns the scrape `job` label itself (`integrations/metrics_endpoint/<id>-…`). The app's `ibd_job_runs_total` / `ibd_job_last_success_timestamp_seconds` also used `job`, which Prometheus would rename to `exported_job`, so the five job-freshness rules could never match. The label is now `task`; rules, tests and dashboard updated (dashboard `up` query uses `job=~".*ibd-backend"`).
