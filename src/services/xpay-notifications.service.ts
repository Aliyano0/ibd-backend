/**
 * XPay customer/ops notifications (spec 041 §10 — gap **G-1**).
 *
 * `xpay.service.ts` decides *what happened*; this module decides *who is told*. The
 * split exists for one reason: every function here is safe to call detached. §10
 * requires the sends to happen **after** the webhook 2xx, so the transitions fire
 * these through `runDetached` — which means a problem with an email (no address, a
 * template that throws, a mail provider outage) must never reach the payment path.
 *
 * Each function therefore:
 *  · loads only the fields it needs and **skips with a warning** when no recipient
 *    exists — an `EmailLog` row addressed to nobody helps no one
 *  · **never throws**, so callers keep a single code path and need no `try`/`catch`
 *    around a notification
 *  · logs a `metric:` tag (§13) so the *notification* is observable, not only the
 *    payment state it reports — a silent notification layer is the failure this
 *    whole module was written to fix
 */

import { prisma } from "@config/database.js";
import {
  sendXPayAmountMismatchAlertEmail,
  sendXPayPaymentExpiredEmail,
  sendXPayPaymentFailedEmail,
} from "./email.service.js";
import { resolveOrderRecipient } from "./order-email.service.js";
import { describeError } from "@utils/describe-error.js";
import { xpayMetrics } from "@utils/metrics.js";
import logger from "@utils/logger.js";

/**
 * Only the fields a notification needs. `shippingAddress` is included because a
 * guest order's name lives in it (`Order` has `guestEmail` but no guest name).
 */
const loadNotifiableOrder = (orderId: string) =>
  prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      orderNumber: true,
      displayNumber: true,
      userId: true,
      guestEmail: true,
      shippingAddress: true,
      user: { select: { email: true, fullName: true } },
    },
  });

/**
 * §10 — "Payment failed — try again or choose another method".
 *
 * Triggered by the terminal transition in `markIntentFailed`, i.e. only when an
 * attempt actually moved to `FAILED`. An out-of-order failure for an already-paid
 * order returns before reaching here (A1), so a recovered payment can never send
 * both a failure email and a receipt for the same intent.
 */
export const notifyPaymentFailed = async (params: { orderId: string }): Promise<void> => {
  try {
    const order = await loadNotifiableOrder(params.orderId);

    if (!order) {
      logger.warn("XPay failure email skipped — order not found", { orderId: params.orderId });
      return;
    }

    const recipient = resolveOrderRecipient(order);

    if (!recipient.email) {
      logger.warn("XPay failure email skipped — no customer email on the order", {
        orderId: order.id,
        orderNumber: order.orderNumber,
      });
      return;
    }

    await sendXPayPaymentFailedEmail(
      { orderNumber: order.orderNumber, displayNumber: order.displayNumber, userId: order.userId },
      { customerEmail: recipient.email, customerName: recipient.name },
    );

    logger.info("XPay payment-failed email sent to customer", {
      orderId: order.id,
      orderNumber: order.orderNumber,
      metric: "xpay.payment.failed",
    });
    // §13's `xpay.payment.failed` as a scraped series (the log line stays for forensics).
    xpayMetrics.paymentFailed.inc();
  } catch (error) {
    logger.error("XPay payment-failed email could not be sent", {
      orderId: params.orderId,
      error: describeError(error),
    });
  }
};

/**
 * §10 — the abandoned-order notification, sent by the sweep that cancels the order
 * and releases its stock (§9.2). The email's copy states the cancellation rather
 * than §10's "still waiting" wording; the reasoning is recorded on
 * `sendXPayPaymentExpiredEmail`.
 */
export const notifyOrderAbandoned = async (params: { orderId: string }): Promise<void> => {
  try {
    const order = await loadNotifiableOrder(params.orderId);

    if (!order) {
      logger.warn("XPay abandoned-order email skipped — order not found", {
        orderId: params.orderId,
      });
      return;
    }

    const recipient = resolveOrderRecipient(order);

    if (!recipient.email) {
      logger.warn("XPay abandoned-order email skipped — no customer email on the order", {
        orderId: order.id,
        orderNumber: order.orderNumber,
      });
      return;
    }

    await sendXPayPaymentExpiredEmail(
      { orderNumber: order.orderNumber, displayNumber: order.displayNumber, userId: order.userId },
      { customerEmail: recipient.email, customerName: recipient.name },
    );

    logger.info("XPay abandoned-order email sent to customer", {
      orderId: order.id,
      orderNumber: order.orderNumber,
      metric: "xpay.payment.abandoned",
    });
    xpayMetrics.paymentAbandoned.inc();
  } catch (error) {
    logger.error("XPay abandoned-order email could not be sent", {
      orderId: params.orderId,
      error: describeError(error),
    });
  }
};

/**
 * §10 / §12.4 (A2) — the amount-mismatch alert to ops.
 *
 * `reference` is the **webhook's event key**, not an HTTP request id: this path is
 * entered from XPay's notification, which has no request of ours to point at. The
 * event key is what ties the alert to the ledger row for that delivery, so it is the
 * most useful identifier to put in front of a human — and it is carried into the
 * email body (never into the customer's response).
 */
export const notifyAmountMismatch = async (params: {
  orderId: string;
  reference: string;
  paymentIntentId: string | null;
  reportedAmount: string | number | null;
  expectedAmount: string | number | null;
  currency: string | null;
}): Promise<void> => {
  try {
    const order = await loadNotifiableOrder(params.orderId);

    if (!order) {
      logger.warn("XPay amount-mismatch alert skipped — order not found", {
        orderId: params.orderId,
        reference: params.reference,
      });
      return;
    }

    await sendXPayAmountMismatchAlertEmail({
      orderId: order.id,
      orderNumber: order.orderNumber,
      displayNumber: order.displayNumber,
      reference: params.reference,
      paymentIntentId: params.paymentIntentId,
      reportedAmount: params.reportedAmount,
      expectedAmount: params.expectedAmount,
      currency: params.currency,
    });

    // Logged at `error`: the customer was charged and we are holding the order, so
    // this is an incident until a human resolves it, not a routine notification.
    logger.error("XPay amount-mismatch alert emailed to ops", {
      orderId: order.id,
      orderNumber: order.orderNumber,
      reference: params.reference,
      metric: "xpay.amount_mismatch",
    });
    // Deliberately after the email: this counter exists so an alert can fire on the
    // *rate* of unreconciled charges, and one that never reached a human is worse, not
    // quieter — the catch branch below raises the missing email separately.
    xpayMetrics.amountMismatch.inc();
  } catch (error) {
    logger.error("XPay amount-mismatch alert could not be sent", {
      orderId: params.orderId,
      reference: params.reference,
      error: describeError(error),
    });
  }
};
