/**
 * XPay reconciliation jobs (spec 041 §8.3).
 *
 * Three bounded, breaker-aware sweeps registered in `jobs/index.ts`. They exist
 * because XPay documents **no** webhook ordering or delivery guarantee, so the
 * webhook cannot be the only way state advances:
 *
 *  · `reconcileStrandedIntents`       — the primary safety net for a lost webhook
 *  · `replayUnprocessedNotifications` — retries ledger rows that never applied
 *  · `sweepAbandonedOrders`           — closes orders nobody is going to pay
 *
 * Rules shared by all three:
 *  · **Bounded** — `XPAY_RECONCILE_BATCH_SIZE` per run, so a backlog cannot
 *    monopolise the event loop or generate an unbounded number of API calls.
 *  · **Breaker-aware** — when the breaker is OPEN the XPay calls are skipped and
 *    retried next cycle. An outage must never cause a retry storm; the orders
 *    simply stay `PENDING` until XPay recovers.
 *  · **Idempotent** — every state change goes through the same conditional
 *    transitions the webhook uses, so a replay cannot apply anything twice.
 */

import { prisma } from "@config/database.js";
import { XPAY_CONFIG } from "@config/xpay.js";
import { restockOrderItems } from "@services/order-stock.service.js";
import { invalidatePublicCache } from "@utils/public-cache.js";
import { xpayBreaker } from "@services/xpay.client.js";
import {
  XPAY_NON_TERMINAL_PI_STATUSES,
  isNonTerminalPiStatus,
  isSucceededPiStatus,
} from "@services/xpay.constants.js";
import {
  applySucceededIntent,
  correlateXPayEvent,
  dispatchXPayEvent,
  markIntentFailed,
  reconcileAttemptWithXPay,
  repairStrandedSuccess,
  syntheticPayloadFromRetrieve,
  type XPayWebhookPayload,
} from "@services/xpay.service.js";
import { notifyOrderAbandoned } from "@services/xpay-notifications.service.js";
import { alertOps } from "@services/ops-alert.service.js";
import { describeError } from "@utils/describe-error.js";
import { runDetached } from "@utils/detached.js";
import { xpayMetrics } from "@utils/metrics.js";
import { markXPayWork } from "@utils/xpay-work.js";
import logger from "@utils/logger.js";

const breakerIsOpen = (): boolean => xpayBreaker.snapshot().state === "OPEN";

/**
 * A sweep is background work, so it may cost one **cycle** — never the process.
 *
 * This wrapper is the fix for the 2026-09-29 outage. `reconcileStrandedIntents` opened with
 * a `prisma.xPayPaymentAttempt.findMany()` that sat *outside* its per-attempt `try`
 * (correctly — a per-item catch cannot cover the read that produces the items). Neon
 * answered nothing for the moment it took to trip the socket timeout, the promise rejected,
 * the rejection reached the process-level handler, and `server.ts` shut the API down:
 *
 *   PrismaClientKnownRequestError (P1008, DriverAdapterError: SocketTimeout)
 *     → unhandledRejection → "Starting graceful shutdown…"
 *
 * Two independent mistakes met there, and only one of them was in this file: the jobs were
 * registered as `void job()` (`jobs/index.ts`), which turns any rejection into an unhandled
 * one, and nothing in the sweep contained the failure. Both are fixed — this wrapper makes
 * the containment a property of the sweep itself, so it holds for every caller (the cron
 * entry, a manual `npx tsx` run, a test) rather than only for the scheduler.
 *
 * What it deliberately does **not** do: retry. A sweep that could not read the database has
 * nothing to reconcile and must not spend the cycle retrying into the same outage; the next
 * cycle is minutes away, and every rule in this file already assumes "skip and try later".
 * Failures are still counted (`xpay.reconcile.errors`) and logged with the error, so a
 * sustained failure is visible rather than silently absent from the report.
 */
const containSweepFailure =
  (name: string, sweep: () => Promise<void>): (() => Promise<void>) =>
  async (): Promise<void> => {
    try {
      await sweep();
    } catch (error) {
      logger.error(`[XPayReconcile] ${name} aborted — it will retry on the next cycle`, {
        error: describeError(error),
      });
      xpayMetrics.reconcileErrors.inc();
    }
  };

/**
 * Resolves attempts left non-terminal — the classic "customer paid but the
 * webhook never arrived" case. This is the primary safety net.
 *
 * Not exported directly: the exported name is the failure-contained wrapper below.
 */
const reconcileStrandedIntentsImpl = async (): Promise<void> => {
  if (breakerIsOpen()) {
    logger.info("[XPayReconcile] Breaker OPEN — skipping this cycle");
    return;
  }

  const cutoff = new Date(Date.now() - XPAY_CONFIG.reconcileAfterMinutes * 60_000);

  const attempts = await prisma.xPayPaymentAttempt.findMany({
    where: {
      piStatus: { in: [...XPAY_NON_TERMINAL_PI_STATUSES] },
      createdAt: { lt: cutoff },
    },
    orderBy: { createdAt: "asc" },
    take: XPAY_CONFIG.reconcileBatchSize,
    select: {
      id: true,
      xpayPaymentIntentId: true,
      orderId: true,
      piStatus: true,
      amountSent: true,
      currency: true,
    },
  });

  if (attempts.length === 0) return;
  markXPayWork(); // work remains: keep the fast schedule until it drains

  let fulfilled = 0;
  let failed = 0;

  for (const attempt of attempts) {
    try {
      const { outcome, piStatus, amount, currency, transactionDetails } =
        await reconcileAttemptWithXPay(attempt);
      const synthetic = syntheticPayloadFromRetrieve(
        attempt.xpayPaymentIntentId,
        piStatus,
        amount,
        currency,
        // §6.15: carries the money verdict, so a failure found by the sweep is recorded
        // with the same curated reason a webhook-discovered one gets.
        transactionDetails,
      );

      if (outcome === "succeeded") {
        const correlation = await correlateXPayEvent({
          payment_intent_id: attempt.xpayPaymentIntentId,
        });
        if (correlation) {
          const result = await applySucceededIntent(correlation, synthetic);
          if (result.applied) fulfilled += 1;
        }
        continue;
      }

      if (outcome === "failed") {
        const correlation = await correlateXPayEvent({
          payment_intent_id: attempt.xpayPaymentIntentId,
        });
        if (correlation) {
          await markIntentFailed(correlation, synthetic);
          failed += 1;
        }
        continue;
      }

      // Still non-terminal: record the raw status and leave it to the sweep, which
      // owns the grace-window decision. Declaring an attempt abandoned is not this
      // job's call.
      await prisma.xPayPaymentAttempt.update({
        where: { id: attempt.id },
        data: { piStatus },
      });
    } catch (error) {
      // One bad attempt must not abort the batch — the next one may be fine.
      logger.warn("[XPayReconcile] Attempt reconciliation failed", {
        attemptId: attempt.id,
        paymentIntentId: attempt.xpayPaymentIntentId,
        error: describeError(error),
      });

      // §13 `xpay.reconcile.errors` — a failed sweep iteration (see the replay sweep for the
      // reasoning): one attempt is retried next cycle, a sustained rate means the safety net
      // that catches lost webhooks is itself failing.
      xpayMetrics.reconcileErrors.inc();
    }
  }

  logger.info("[XPayReconcile] Stranded-intent pass complete", {
    scanned: attempts.length,
    fulfilled,
    failed,
  });
};

/**
 * Replays ledger rows that were accepted but never applied (§4.4 / G2).
 *
 * The ledger *is* our dead-letter queue: `processedAt = null` means "XPay
 * delivered this and we failed to apply it". Replaying is safe because the
 * dispatch path is idempotent (terminal guards + conditional transitions), and it
 * stops at `XPAY_WEBHOOK_MAX_ATTEMPTS` so a permanently broken event cannot be
 * retried forever — at that point it is dead-lettered and alerted on instead.
 */
/**
 * Not exported directly: the exported name is the failure-contained wrapper at the foot of
 * this file, which is what keeps a rejected sweep from becoming an unhandled rejection.
 */
const replayUnprocessedNotificationsImpl = async (): Promise<void> => {
  const cutoff = new Date(Date.now() - 5 * 60_000); // let the live path have first go

  const rows = await prisma.processedWebhookEvent.findMany({
    where: {
      processedAt: null,
      receivedAt: { lt: cutoff },
      attempts: { lt: XPAY_CONFIG.webhookMaxAttempts },
    },
    orderBy: { receivedAt: "asc" },
    take: XPAY_CONFIG.reconcileBatchSize,
    select: { id: true, eventKey: true, payload: true },
  });

  if (rows.length === 0) return;
  markXPayWork();

  let applied = 0;
  let stillFailing = 0;

  for (const row of rows) {
    const payload = row.payload as XPayWebhookPayload | null;

    if (!payload) {
      // Nothing to replay. Mark it processed so it stops being selected forever.
      await prisma.processedWebhookEvent.update({
        where: { id: row.id },
        data: { processedAt: new Date(), lastError: "Payload missing; marked processed" },
      });
      continue;
    }

    try {
      const correlation = await correlateXPayEvent(payload);
      const result = await dispatchXPayEvent(payload, correlation);

      const afterUpdate = await prisma.processedWebhookEvent.update({
        where: { id: row.id },
        data: {
          processedAt: new Date(),
          attempts: { increment: 1 },
          lastAttemptAt: new Date(),
          lastError: null,
        },
        select: { attempts: true },
      });

      if (result.applied) {
        applied += 1;
        xpayMetrics.reconcileApplied.inc();

        // §13 `xpay.webhook.apply_attempts` (G2) — how many tries this event actually needed,
        // observed only when it finally applied. The first-shot path also observes 1, so a p95
        // above the §13 threshold of 2 can only come from events that needed replays: that is
        // the signal, and it is invisible if the sweep does not report its own attempt counts.
        xpayMetrics.webhookApplyAttempts.observe(afterUpdate.attempts);
      }
    } catch (error) {
      const afterUpdate = await prisma.processedWebhookEvent.update({
        where: { id: row.id },
        data: {
          attempts: { increment: 1 },
          lastAttemptAt: new Date(),
          lastError: error instanceof Error ? error.message : String(error),
        },
        select: { attempts: true },
      });

      stillFailing += 1;

      // §13 `xpay.reconcile.errors`: one sweep iteration failed. The sweep is idempotent, so
      // this row is simply retried next cycle — the series matters because it is the only thing
      // that says the reconciliation safety net itself is broken (the dead_letter counter only
      // fires after replaying has *given up*, which is much later and much louder).
      xpayMetrics.reconcileErrors.inc();

      if (afterUpdate.attempts >= XPAY_CONFIG.webhookMaxAttempts) {
        // Dead-lettered: stop retrying and make it impossible to miss. This is the
        // one signal that a genuinely paid order may be sitting unfulfilled.
        logger.error("[XPayReconcile] Webhook event dead-lettered — manual review required", {
          eventKey: row.eventKey,
          attempts: afterUpdate.attempts,
          metric: "xpay.webhook.dead_letter",
        });
        xpayMetrics.deadLetter.inc();

        // §13 asks for "any value > 0 → alert", and this is the row where silence is
        // most expensive: the event is evidence that money arrived for an order we
        // never fulfilled. Emailed as well as logged (awaited here — a job has no
        // response to protect), deduped per metric so a provider outage cannot send
        // one email per unapplied event.
        await alertOps({
          metric: "xpay.webhook.dead_letter",
          title: "XPay webhook dead-lettered — an order may be paid but unfulfilled",
          details: [
            `eventKey: ${row.eventKey}`,
            `attempts: ${afterUpdate.attempts}`,
            "next: inspect ProcessedWebhookEvent, apply the event by hand if it is a paid order",
          ],
        });
      }
    }
  }

  logger.info("[XPayReconcile] Unprocessed-notification replay complete", {
    scanned: rows.length,
    applied,
    stillFailing,
  });
};

/**
 * Closes orders nobody is going to pay and releases their stock (§8.3).
 *
 * Two rules bound it, both about money:
 *
 *  · The restock is guarded by the conditional `paymentStatus: 'PENDING'`
 *    transition: if a payment landed between our query and this update, the
 *    transition loses and **no stock is released** — the A2 rule ("never restock
 *    when we cannot prove no money moved") enforced by construction rather than by
 *    hoping the timing works out.
 *  · An attempt we already recorded as `succeeded` is **repaired, never cancelled** —
 *    `repairStrandedSuccess`, shared with the status read path, which repairs the same shape
 *    before the panel can be told that a paid order is retryable — and an attempt we cannot
 *    verify (non-terminal while the breaker is open) is left for the next cycle. Cancelling is
 *    the last resort, reached only when the provider has told us, or when our own ledger is
 *    terminal-and-unsuccessful.
 */
/**
 * Not exported directly: the exported name is the failure-contained wrapper at the foot of
 * this file, which is what keeps a rejected sweep from becoming an unhandled rejection.
 */
const sweepAbandonedOrdersImpl = async (): Promise<void> => {
  const cutoff = new Date(Date.now() - XPAY_CONFIG.orderAbandonHours * 3_600_000);

  const candidates = await prisma.order.findMany({
    where: {
      paymentMethod: "XPAY_ONLINE",
      paymentStatus: "PENDING",
      status: "PENDING",
      createdAt: { lt: cutoff },
    },
    take: XPAY_CONFIG.reconcileBatchSize,
    orderBy: { createdAt: "asc" },
    include: {
      payment: { select: { id: true, paymentStatus: true } },
      items: { select: { productId: true, variantId: true, quantity: true } },
      xpayAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });

  if (candidates.length === 0) return;
  markXPayWork();

  let cancelled = 0;
  let skippedLive = 0;
  let skippedUnverifiable = 0;
  let fulfilledInstead = 0;

  for (const order of candidates) {
    if (!order.payment) continue;

    const latestAttempt = order.xpayAttempts[0];

    // An attempt newer than the grace window means the customer may still be
    // paying, so leave it alone.
    if (latestAttempt && latestAttempt.createdAt >= cutoff) {
      skippedLive += 1;
      continue;
    }

    // ── Money moved? Then never release stock (§9.2 / A2) ─────────────────────
    //
    // The sweep is the last line of defence, so "we cannot prove no money moved" has to
    // mean "touch nothing". Two shapes reach this point with money already taken, and
    // both are answered *before* the cancel below.
    //
    // 1. Our own ledger says the attempt `succeeded`: a verified payment whose
    //    fulfilment never completed. Repair it (idempotently — safe every cycle) instead
    //    of cancelling an order the customer has paid for.
    if (latestAttempt && isSucceededPiStatus(latestAttempt.piStatus)) {
      try {
        if (await repairStrandedSuccess(latestAttempt, "sweep")) fulfilledInstead += 1;
      } catch (error) {
        // One bad repair must not abort the batch — and the order is left for the next cycle,
        // never cancelled: a failed fulfilment attempt is not evidence that no money moved.
        logger.error("[XPayReconcile] Stranded-success repair failed — order left untouched", {
          orderId: order.id,
          paymentIntentId: latestAttempt.xpayPaymentIntentId,
          error: describeError(error),
        });

        // §13 `xpay.reconcile.errors` — the same series as this sweep's other per-order catch.
        xpayMetrics.reconcileErrors.inc();
      }

      continue; // paid — do not cancel, do not restock
    }

    // 2. A non-terminal attempt: ask the provider once more. This retrieve is the A2
    //    API call that makes releasing stock safe.
    if (latestAttempt && isNonTerminalPiStatus(latestAttempt.piStatus)) {
      if (breakerIsOpen()) {
        // The breaker is open, so this order cannot be verified at all — and unlike the
        // retrieve-free paths, this one *needs* an answer. Leave it for the next cycle
        // rather than cancelling on an assumption; the customer's stock stays held
        // rather than being sold twice.
        skippedUnverifiable += 1;
        continue;
      }

      try {
        const { outcome, piStatus, amount, currency } = await reconcileAttemptWithXPay({
          xpayPaymentIntentId: latestAttempt.xpayPaymentIntentId,
          orderId: order.id,
        });

        if (outcome === "succeeded") {
          const correlation = await correlateXPayEvent({
            payment_intent_id: latestAttempt.xpayPaymentIntentId,
          });

          if (correlation) {
            await applySucceededIntent(
              correlation,
              syntheticPayloadFromRetrieve(
                latestAttempt.xpayPaymentIntentId,
                piStatus,
                amount,
                currency,
              ),
            );
            fulfilledInstead += 1;
            continue; // it was paid after all — do not cancel, do not restock
          }
        }
      } catch (error) {
        // Could not verify the outcome → touch nothing this cycle. Releasing stock
        // on an unverified outcome is how a paid order loses its inventory.
        logger.warn("[XPayReconcile] Pre-sweep verification failed — order left untouched", {
          orderId: order.id,
          error: describeError(error),
        });

        // §13 `xpay.reconcile.errors` — the retrieve call that decides whether this order may be
        // cancelled (and its stock released) could not be made, so nothing was touched. Failing
        // safe is correct; a sustained rate is still a sweep that is not doing its job.
        xpayMetrics.reconcileErrors.inc();
        continue;
      }
    }

    try {
      const didCancel = await prisma.$transaction(async (tx) => {
        const transitioned = await tx.payment.updateMany({
          where: { id: order.payment!.id, paymentStatus: "PENDING" },
          data: {
            paymentStatus: "FAILED",
            xpayFailureCode: "ABANDONED",
            xpayFailureMessage: `No payment progress within ${XPAY_CONFIG.orderAbandonHours}h`,
            xpayIntentLockedAt: null,
          },
        });

        // count === 0 → a payment landed, or another worker swept it. Either way:
        // do not restock. This is the A2 guard.
        if (transitioned.count === 0) return false;

        const released = await tx.order.updateMany({
          where: { id: order.id, status: "PENDING" },
          data: {
            status: "CANCELLED",
            paymentStatus: "FAILED",
            cancelledAt: new Date(),
            cancelReason: "Payment not completed",
          },
        });

        // Cancelled or moved on since it was picked: whoever cancelled it already restocked (spec 051 §7.8)
        if (released.count === 0) return false;

        await restockOrderItems(tx, order.items);
        return true;
      });

      if (didCancel) {
        cancelled += 1;

        // Spec 050: stock went back on sale. This runs outside any HTTP request, so the write hook
        // cannot see it; clear the public catalogue cache here, after the commit, instead.
        invalidatePublicCache("xpay.sweep-abandoned restock");

        // §10 — the customer is told their hold was released. Detached for the same
        // reason as the webhook path: a sweep must never fail because mail did.
        runDetached("xpay.order-abandoned", () => notifyOrderAbandoned({ orderId: order.id }));
      }
    } catch (error) {
      logger.error("[XPayReconcile] Abandoned-order sweep failed for one order", {
        orderId: order.id,
        error: describeError(error),
      });

      // §13 `xpay.reconcile.errors` — one failed sweep iteration. The order stays PENDING and is
      // picked up next cycle rather than being cancelled on a failed transaction.
      xpayMetrics.reconcileErrors.inc();
    }
  }

  logger.info("[XPayReconcile] Abandoned-order sweep complete", {
    scanned: candidates.length,
    cancelled,
    skippedLive,
    skippedUnverifiable,
    fulfilledInstead,
  });
};

// ── The three sweeps, as callers see them ────────────────────────────────────
//
// Declared **after** their implementations on purpose: `containSweepFailure` is called at
// module-evaluation time, so a wrapper placed above its `const` would hit the temporal dead
// zone and fail the import rather than the sweep.
//
// These are the only exported entry points, and each one is guaranteed not to reject — which
// is what `initializeJobs()` relies on when it registers them.

/** Lost-webhook safety net: resolve attempts left non-terminal (§8.3). */
export const reconcileStrandedIntents = containSweepFailure(
  "Stranded-intent pass",
  reconcileStrandedIntentsImpl,
);

/** Replay ledger rows that were accepted but never applied (§4.4). */
export const replayUnprocessedNotifications = containSweepFailure(
  "Notification replay",
  replayUnprocessedNotificationsImpl,
);

/** Close orders nobody is going to pay, and release their stock (§9.2). */
export const sweepAbandonedOrders = containSweepFailure(
  "Abandoned-order sweep",
  sweepAbandonedOrdersImpl,
);
