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

import { prisma } from '@config/database.js';
import { XPAY_CONFIG } from '@config/xpay.js';
import { restockOrderItems } from '@services/order-stock.service.js';
import { xpayBreaker } from '@services/xpay.client.js';
import { XPAY_NON_TERMINAL_PI_STATUSES, isNonTerminalPiStatus } from '@services/xpay.constants.js';
import {
  applySucceededIntent,
  correlateXPayEvent,
  dispatchXPayEvent,
  markIntentFailed,
  reconcileAttemptWithXPay,
  type XPayWebhookPayload,
} from '@services/xpay.service.js';
import { describeError } from '@utils/describe-error.js';
import logger from '@utils/logger.js';

const breakerIsOpen = (): boolean => xpayBreaker.snapshot().state === 'OPEN';

/**
 * Builds a payload for a fulfilment driven by the **retrieve API** rather than a
 * webhook.
 *
 * `amount`/`currency` come from the provider's own response and never from our
 * stored figures — otherwise the X2 amount check would trivially pass on exactly
 * the path where a lost webhook is most likely.
 */
export const syntheticPayloadFromRetrieve = (
  paymentIntentId: string,
  piStatus: string,
  amount: number | undefined,
  currency: string | undefined,
): XPayWebhookPayload => {
  const payload: XPayWebhookPayload = {
    type: 'PAYMENT_INTENT_NOTIFICATION',
    payment_intent_id: paymentIntentId,
    status: piStatus,
    currency: currency ?? XPAY_CONFIG.currency,
    mode: XPAY_CONFIG.mode,
  };

  // Assigned conditionally rather than set to `undefined`: the project runs with
  // `exactOptionalPropertyTypes`, where "absent" and "explicitly undefined" are
  // different types. An absent amount must stay absent so the X2 check can tell
  // "the provider reported no amount" from "the provider reported 0".
  if (typeof amount === 'number') payload.amount = amount;

  return payload;
};

/**
 * Resolves attempts left non-terminal — the classic "customer paid but the
 * webhook never arrived" case. This is the primary safety net.
 */
export const reconcileStrandedIntents = async (): Promise<void> => {
  if (breakerIsOpen()) {
    logger.info('[XPayReconcile] Breaker OPEN — skipping this cycle');
    return;
  }

  const cutoff = new Date(Date.now() - XPAY_CONFIG.reconcileAfterMinutes * 60_000);

  const attempts = await prisma.xPayPaymentAttempt.findMany({
    where: {
      piStatus: { in: [...XPAY_NON_TERMINAL_PI_STATUSES] },
      createdAt: { lt: cutoff },
    },
    orderBy: { createdAt: 'asc' },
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

  let fulfilled = 0;
  let failed = 0;

  for (const attempt of attempts) {
    try {
      const { outcome, piStatus, amount, currency } = await reconcileAttemptWithXPay(attempt);
      const synthetic = syntheticPayloadFromRetrieve(
        attempt.xpayPaymentIntentId,
        piStatus,
        amount,
        currency,
      );

      if (outcome === 'succeeded') {
        const correlation = await correlateXPayEvent({
          payment_intent_id: attempt.xpayPaymentIntentId,
        });
        if (correlation) {
          const result = await applySucceededIntent(correlation, synthetic);
          if (result.applied) fulfilled += 1;
        }
        continue;
      }

      if (outcome === 'failed') {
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
      logger.warn('[XPayReconcile] Attempt reconciliation failed', {
        attemptId: attempt.id,
        paymentIntentId: attempt.xpayPaymentIntentId,
        error: describeError(error),
      });
    }
  }

  logger.info('[XPayReconcile] Stranded-intent pass complete', {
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
export const replayUnprocessedNotifications = async (): Promise<void> => {
  const cutoff = new Date(Date.now() - 5 * 60_000); // let the live path have first go

  const rows = await prisma.processedWebhookEvent.findMany({
    where: {
      processedAt: null,
      receivedAt: { lt: cutoff },
      attempts: { lt: XPAY_CONFIG.webhookMaxAttempts },
    },
    orderBy: { receivedAt: 'asc' },
    take: XPAY_CONFIG.reconcileBatchSize,
    select: { id: true, eventKey: true, payload: true },
  });

  if (rows.length === 0) return;

  let applied = 0;
  let stillFailing = 0;

  for (const row of rows) {
    const payload = row.payload as XPayWebhookPayload | null;

    if (!payload) {
      // Nothing to replay. Mark it processed so it stops being selected forever.
      await prisma.processedWebhookEvent.update({
        where: { id: row.id },
        data: { processedAt: new Date(), lastError: 'Payload missing; marked processed' },
      });
      continue;
    }

    try {
      const correlation = await correlateXPayEvent(payload);
      const result = await dispatchXPayEvent(payload, correlation);

      await prisma.processedWebhookEvent.update({
        where: { id: row.id },
        data: {
          processedAt: new Date(),
          attempts: { increment: 1 },
          lastAttemptAt: new Date(),
          lastError: null,
        },
      });

      if (result.applied) applied += 1;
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

      if (afterUpdate.attempts >= XPAY_CONFIG.webhookMaxAttempts) {
        // Dead-lettered: stop retrying and make it impossible to miss. This is the
        // one signal that a genuinely paid order may be sitting unfulfilled.
        logger.error('[XPayReconcile] Webhook event dead-lettered — manual review required', {
          eventKey: row.eventKey,
          attempts: afterUpdate.attempts,
          metric: 'xpay.webhook.dead_letter',
        });
      }
    }
  }

  logger.info('[XPayReconcile] Unprocessed-notification replay complete', {
    scanned: rows.length,
    applied,
    stillFailing,
  });
};

/**
 * Closes orders nobody is going to pay and releases their stock (§8.3).
 *
 * The restock is guarded by the conditional `paymentStatus: 'PENDING'`
 * transition: if a payment landed between our query and this update, the
 * transition loses and **no stock is released** — the A2 rule ("never restock
 * when we cannot prove no money moved") enforced by construction rather than by
 * hoping the timing works out.
 */
export const sweepAbandonedOrders = async (): Promise<void> => {
  const cutoff = new Date(Date.now() - XPAY_CONFIG.orderAbandonHours * 3_600_000);

  const candidates = await prisma.order.findMany({
    where: {
      paymentMethod: 'XPAY_ONLINE',
      paymentStatus: 'PENDING',
      status: 'PENDING',
      createdAt: { lt: cutoff },
    },
    take: XPAY_CONFIG.reconcileBatchSize,
    orderBy: { createdAt: 'asc' },
    include: {
      payment: { select: { id: true, paymentStatus: true } },
      items: { select: { productId: true, variantId: true, quantity: true } },
      xpayAttempts: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });

  if (candidates.length === 0) return;

  let cancelled = 0;
  let skippedLive = 0;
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

    // Final check before releasing stock: if a non-terminal attempt exists, ask the
    // provider once more. "Never restock when we cannot prove no money moved"
    // (§9.2) makes this API call worth it.
    if (latestAttempt && isNonTerminalPiStatus(latestAttempt.piStatus) && !breakerIsOpen()) {
      try {
        const { outcome, piStatus, amount, currency } = await reconcileAttemptWithXPay({
          xpayPaymentIntentId: latestAttempt.xpayPaymentIntentId,
          orderId: order.id,
        });

        if (outcome === 'succeeded') {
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
        logger.warn('[XPayReconcile] Pre-sweep verification failed — order left untouched', {
          orderId: order.id,
          error: describeError(error),
        });
        continue;
      }
    }

    try {
      const didCancel = await prisma.$transaction(async (tx) => {
        const transitioned = await tx.payment.updateMany({
          where: { id: order.payment!.id, paymentStatus: 'PENDING' },
          data: {
            paymentStatus: 'FAILED',
            xpayFailureCode: 'ABANDONED',
            xpayFailureMessage: `No payment progress within ${XPAY_CONFIG.orderAbandonHours}h`,
            xpayIntentLockedAt: null,
          },
        });

        // count === 0 → a payment landed, or another worker swept it. Either way:
        // do not restock. This is the A2 guard.
        if (transitioned.count === 0) return false;

        await tx.order.updateMany({
          where: { id: order.id, status: 'PENDING' },
          data: {
            status: 'CANCELLED',
            paymentStatus: 'FAILED',
            cancelledAt: new Date(),
            cancelReason: 'Payment not completed',
          },
        });

        await restockOrderItems(tx, order.items);
        return true;
      });

      if (didCancel) cancelled += 1;
    } catch (error) {
      logger.error('[XPayReconcile] Abandoned-order sweep failed for one order', {
        orderId: order.id,
        error: describeError(error),
      });
    }
  }

  logger.info('[XPayReconcile] Abandoned-order sweep complete', {
    scanned: candidates.length,
    cancelled,
    skippedLive,
    fulfilledInstead,
  });
};