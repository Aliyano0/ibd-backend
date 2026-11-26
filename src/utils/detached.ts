/**
 * Fire-and-forget work that must not sit in a request or webhook path.
 *
 * Spec 041 §10 is explicit: notification sends happen **after** the webhook 2xx,
 * never inside the request path. XPay retries a webhook that does not answer
 * promptly, so awaiting an SMTP conversation (seconds, and against a provider that
 * can be down) before replying would turn an email outage into a payment-outage
 * retry storm — and a throw from a mail template must never fail a *payment*.
 *
 * The deferral is why this is a helper rather than plain `void task()`:
 *  · `Promise.resolve().then(task)` moves the call off the current tick and also
 *    converts a synchronous throw inside `task()` into a rejection, which a bare
 *    `void task()` would let escape and crash the process.
 *  · `.catch` guarantees a rejection is logged instead of becoming an unhandled
 *    rejection — the failure mode that takes the process down in Node.
 *
 * Callers keep the decision of *what* to send; this only guarantees *when* and
 * that a failure stays contained.
 */

import { describeError } from "./describe-error.js";
import logger from "./logger.js";

export const runDetached = (label: string, task: () => Promise<void>): void => {
  void Promise.resolve()
    .then(task)
    .catch((error: unknown) => {
      // `label` names the notification (e.g. `xpay.payment-failed`) so a burst of
      // failures is attributable to one sender without reading stack traces.
      logger.error(`Detached task failed: ${label}`, { error: describeError(error) });
    });
};
