/**
 * Prometheus metrics (spec 041 §13) — the vehicle §13.1 asked for.
 *
 * Until now every §13 tag was emitted as a `metric:` **log field**, which cannot be
 * aggregated (no rates, no percentiles, no standing conditions). That gap is recorded
 * in `specs/041-xpay-payment-gateway.md` §13.1; this module closes it. The series are
 * scraped by **Grafana Cloud** (Prometheus protocol) and the §13 thresholds become
 * alert rules there.
 *
 * Name mapping is mechanical, so the spec stays the source of truth:
 *
 * | §13 | here |
 * |---|---|
 * | `xpay.intent.create.success` / `.failure` | `xpay_intent_create_total{result=…}` |
 * | `xpay.intent.create.duration` | `xpay_intent_create_duration_seconds` (histogram) |
 * | `xpay.webhook.*` | `xpay_webhook_*_total` |
 * | `xpay.payment.paid` / `.failed` / `.abandoned` | `xpay_payment_*_total` |
 *
 * Two kinds of instrument, on purpose: counters and histograms are **pushed** when the
 * event happens, while gauges describing a *standing condition* are **derived on
 * scrape** (`collect()`). A push-only gauge is refreshed only when something moves —
 * and `pending_older_than_2h` / the `dead_letter` backlog are true precisely when
 * nothing has happened for a while, which is what a push cannot express.
 *
 * The registry is **per process**, like the circuit breaker: under pm2 cluster mode
 * each instance exposes its own. Correct for rates and `increase()` alerts; a
 * cluster-wide absolute gauge would need aggregation in Grafana. Documented in §13.1.
 *
 * `xpay.sdk.load_failure` is deliberately **absent**: §13 marks it frontend-reported,
 * so the frontend's own reporting path owns it.
 */

import {
  Registry,
  Counter,
  Gauge,
  Histogram,
  collectDefaultMetrics,
} from '@prometheus-io/client';
import { getHeapStatistics } from 'node:v8';
import { prisma } from '@config/database.js';
import { XPAY_CONFIG } from '@config/xpay.js';
import { describeError } from '@utils/describe-error.js';
import logger from '@utils/logger.js';

export const metricsRegistry = new Registry();

// Runtime metrics (event loop lag, GC, heap, active handles) — the cheapest way to
// notice a process in trouble, and free with the same scrape.
collectDefaultMetrics({ register: metricsRegistry, prefix: 'ibd_' });

// The default metrics expose heap *used* and *allocated* but not the V8 limit, and used/allocated sits
// at 85-95% on any small process, so it cannot drive a "near the limit" alert. This is the real ceiling.
new Gauge({
  name: 'ibd_nodejs_heap_size_limit_bytes',
  help: 'V8 heap size limit (v8.getHeapStatistics().heap_size_limit).',
  registers: [metricsRegistry],
  collect() {
    this.set(getHeapStatistics().heap_size_limit);
  },
});

const counter = (name: string, help: string, labelNames: string[] = []) =>
  new Counter({ name, help, labelNames, registers: [metricsRegistry] });

const histogram = (name: string, help: string, buckets: number[]) =>
  new Histogram({ name, help, buckets, registers: [metricsRegistry] });

// ── §13 instruments ──────────────────────────────────────────────────────────

export const xpayMetrics = {
  intentCreate: new Counter({
    name: 'xpay_intent_create_total',
    help: 'PaymentIntent creation attempts by outcome',
    labelNames: ['result'],
    registers: [metricsRegistry],
  }),
  webhookReceived: counter('xpay_webhook_received_total', 'Webhook events received'),
  webhookFailed: counter('xpay_webhook_failed_total', 'Webhook events we could not apply'),
  webhookDuplicate: counter('xpay_webhook_duplicate_total', 'Webhook replays deduped'),
  invalidSignature: counter(
    'xpay_webhook_invalid_signature_total',
    'Webhook events with a missing or wrong signature',
  ),
  environmentMismatch: counter(
    'xpay_webhook_environment_mismatch_total',
    'Webhook events refused because the mode does not match this deployment',
  ),
  outOfOrder: counter(
    'xpay_webhook_out_of_order_total',
    'Non-succeeded webhook events that arrived for an already-PAID payment (A1)',
  ),
  unknownOrderRef: counter(
    'xpay_webhook_unknown_order_ref_total',
    'Webhook events whose order reference matches no order (G5)',
  ),
  deadLetter: counter(
    'xpay_webhook_dead_letter_total',
    'Webhook events dead-lettered after max attempts (never applied)',
  ),
  paymentPaid: counter('xpay_payment_paid_total', 'Payments fulfilled'),
  paymentFailed: counter('xpay_payment_failed_total', 'Payments that ended in a terminal failure'),
  paymentAbandoned: counter('xpay_payment_abandoned_total', 'Orders cancelled by the abandon sweep'),
  amountMismatch: counter(
    'xpay_amount_mismatch_total',
    'Verified successes whose amount or currency did not match what we sent (A2)',
  ),
  paidAfterCancel: counter(
    'xpay_paid_after_cancel_total',
    'Money received for a cancelled/refunded order (A7)',
  ),
  orderTotalChanged: counter(
    'xpay_order_total_changed_total',
    'Fulfilled orders whose total no longer matched the amount sent (C4)',
  ),
  indeterminate: counter(
    'xpay_indeterminate_total',
    'Payment outcomes that could not be determined (D1) — reconcile first',
  ),
  attemptCapHit: counter(
    'xpay_attempt_cap_hit_total',
    'Intent requests refused by the per-order attempt cap (B1, carding defence)',
  ),
  lockContention: counter(
    'xpay_intent_lock_contention_total',
    'Intent requests that lost the in-flight lock (B2)',
  ),
  reconcileApplied: counter('xpay_reconcile_applied_total', 'Events applied by a sweep'),
  reconcileErrors: counter('xpay_reconcile_errors_total', 'Sweep iterations that failed'),
  reportSent: counter(
    'xpay_reconcile_report_sent_total',
    'D5 daily reconciliation reports sent — alert on the ABSENCE of an increase',
  ),
  intentCreateDuration: histogram(
    'xpay_intent_create_duration_seconds',
    'PaymentIntent creation duration (p95 > 5 s is the §13 threshold)',
    [0.25, 0.5, 1, 2, 5, 10, 20],
  ),
  webhookApplyAttempts: histogram(
    'xpay_webhook_apply_attempts',
    'Attempts needed to apply an accepted webhook event (p95 > 2 is the §13 threshold)',
    [1, 2, 3, 4, 5, 10],
  ),
} as const;

// ── Derived gauges — §13's "standing condition" rows ─────────────────────────
//
// `collect()` runs on every scrape, so these stay truthful even when nothing has
// happened for hours, which is exactly when they matter. Each one swallows its own
// failure: a database hiccup must degrade one series, never the whole scrape — a
// `/metrics` endpoint that 500s during an incident blinds every alert at once.

new Gauge({
  name: 'xpay_pending_older_than_2h',
  help: 'Non-terminal PaymentIntents older than 2 h — stuck payments (0 is healthy)',
  registers: [metricsRegistry],
  async collect() {
    try {
      const count = await prisma.payment.count({
        where: {
          paymentStatus: 'PENDING',
          xpayPaymentIntentId: { not: null },
          createdAt: { lt: new Date(Date.now() - 2 * 3_600_000) },
        },
      });
      this.set(count);
    } catch (error) {
      logger.warn('Metrics: pending-older-than-2h gauge could not be derived', {
        error: describeError(error),
      });
    }
  },
});

new Gauge({
  name: 'xpay_webhook_dead_letter_backlog',
  help:
    'Ledger rows accepted but never applied after max attempts — an unfulfilled paid order (0 is healthy)',
  registers: [metricsRegistry],
  async collect() {
    try {
      const count = await prisma.processedWebhookEvent.count({
        where: { processedAt: null, attempts: { gte: XPAY_CONFIG.webhookMaxAttempts } },
      });
      this.set(count);
    } catch (error) {
      logger.warn('Metrics: dead-letter backlog gauge could not be derived', {
        error: describeError(error),
      });
    }
  },
});

/**
 * Business signals (spec 043 §6) — derived on scrape, following the same pattern as the two
 * gauges above. The reason to derive rather than push is the same: a stock-out or a stalled
 * checkout funnel is a *standing condition*, and it is true precisely when nothing is happening.
 *
 * **`inventory_low_stock` is a COUNT, not one series per product.** A per-product label would be
 * ~1 series per title and would grow forever with the catalogue — the exact unbounded-label
 * failure 043 §7 forbids. The count answers the actionable question ("should I reorder?"), and
 * per-SKU detail belongs in a Grafana table or a query, not in a label.
 */

new Gauge({
  name: 'ibd_inventory_out_of_stock',
  help: 'Active products at zero stock — pure lost revenue with no other signal (0 is healthy)',
  registers: [metricsRegistry],
  async collect() {
    try {
      const count = await prisma.product.count({
        where: { isActive: true, stockQuantity: { lte: 0 } },
      });
      this.set(count);
    } catch (error) {
      logger.warn('Metrics: out-of-stock gauge could not be derived', {
        error: describeError(error),
      });
    }
  },
});

/**
 * Low stock needs a **raw** count, because the threshold is per-product
 * (`Product.lowStockThreshold`, default 10) rather than a single global constant. Prisma's `where`
 * cannot compare two columns of the same row, so this is the one query here that is not portable
 * through the client. The table is `products` (`@@map`), and the value is bound as a parameter
 * rather than interpolated.
 */
new Gauge({
  name: 'ibd_inventory_low_stock',
  help: 'Active products at or below their own lowStockThreshold (default 10) — the reorder list size',
  registers: [metricsRegistry],
  async collect() {
    try {
      const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count
        FROM "products"
        WHERE "isActive" = true
          AND "stockQuantity" <= "lowStockThreshold"
      `;
      this.set(Number(rows[0]?.count ?? 0));
    } catch (error) {
      logger.warn('Metrics: low-stock gauge could not be derived', {
        error: describeError(error),
      });
    }
  },
});

/**
 * Checkout funnel (043 §6.2). Counters incremented at existing call sites — no new query, no new
 * table, no schema change. Both halves already existed in the database; nothing compared them.
 *
 * The alerting rule is a ratio, and it needs the `and rate(...) > 0.05` guard: without a traffic
 * floor, 3 a.m. with no checkouts evaluates 0/0 and pages. A funnel alert that fires on an empty
 * funnel gets muted within a week.
 */
export const funnelMetrics = {
  checkoutStarted: counter('ibd_checkout_started_total', 'Checkout sessions started'),
  checkoutCompleted: counter('ibd_checkout_completed_total', 'Checkouts that reached a paid order'),
} as const;

/**
 * Database connection health (043 §6.3). Neon is serverless, so pool exhaustion and cold starts
 * are both real failure modes and neither is visible in any existing metric: requests queue
 * rather than error, and the first query after idle takes seconds.
 *
 * `operation` is limited to five Prisma operations on purpose — an unbounded operation label
 * across a large schema is the same trap as 043 §7.
 */
const DB_OPERATIONS = ['findUnique', 'findMany', 'create', 'update', 'aggregate'] as const;

export const dbMetrics = {
  queryDuration: new Histogram({
    name: 'ibd_db_query_duration_seconds',
    help: 'Prisma query duration by operation (5 operations only — see 043 §7)',
    labelNames: ['operation'],
    buckets: [0.01, 0.05, 0.1, 0.5, 1, 2, 5],
    registers: [metricsRegistry],
  }),
  poolActive: new Gauge({
    name: 'ibd_db_pool_active',
    help: 'Prisma connection-pool state (in_use | idle | waiting). waiting > 0 is the first sign of latency',
    labelNames: ['state'],
    registers: [metricsRegistry],
  }),
} as const;

export { DB_OPERATIONS };

/** Observe a Prisma call. A no-op unless the operation is on the allowlist (043 §7). */
export const observeDbQuery = (operation: string, seconds: number): void => {
  if ((DB_OPERATIONS as readonly string[]).includes(operation)) {
    dbMetrics.queryDuration.observe({ operation }, seconds);
  }
};

/**
 * Synthetic checkout (spec 043 §6.4) — the one signal that tests the **outcome** rather than
 * our process.
 *
 * Every other metric here describes the API. None of them can see "the API is up, no error rate,
 * no latency spike, and customers still cannot pay" — a misconfigured key, a broken 3DS flow, or
 * a frontend SDK that never loads all look perfectly healthy from inside the process.
 *
 * The gauge is written by `.github/workflows/synthetic-checkout.yml`, which runs a real sandbox
 * purchase **from outside the Space**. Three consequences that make this worth 2 series:
 *
 *  · it exercises the external dependency, which nothing else does;
 *  · it proves the Space is reachable, so it also covers 042 §2's sleep case;
 *  · it does not depend on Grafana Cloud being up — if the monitoring is broken *and* the
 *    checkout is broken, the workflow's own failure notification still fires.
 *
 * `ibd_synthetic_checkout_success` is 1 on success and 0 on failure; the workflow PUSHes this
 * value through the `/metrics` push endpoint so the alert rule has something to read.
 */
export const syntheticMetrics = {
  success: new Gauge({
    name: 'ibd_synthetic_checkout_success',
    help: '1 if the last end-to-end sandbox checkout succeeded, 0 if it failed, absent if never run',
    registers: [metricsRegistry],
  }),
  duration: new Histogram({
    name: 'ibd_synthetic_checkout_duration_seconds',
    help: 'Duration of the synthetic checkout, for diagnosing a slow but passing run',
    buckets: [1, 2, 5, 10, 20, 30, 60],
    registers: [metricsRegistry],
  }),
} as const;

// A label-free gauge is exported as 0 from construction, which would read as "the last synthetic
// checkout FAILED" and trip `IBDSyntheticCheckoutFailed` 30 minutes after the first scrape, before
// any checkout has run. Drop the implicit sample so the series is absent until the first real result.
syntheticMetrics.success.remove();

/**
 * The scrape payload. `Registry.metrics()` awaits async collectors, so the derived
 * gauges above are resolved before the body is rendered.
 */
export const renderMetrics = async (): Promise<{ contentType: string; body: string }> => ({
  contentType: metricsRegistry.contentType,
  body: await metricsRegistry.metrics(),
});
