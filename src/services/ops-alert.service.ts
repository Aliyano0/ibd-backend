/**
 * Ops alerts — the **notification** half of §13 (spec 041 §13, gap G-4).
 *
 * §13 asks for counters *and* thresholds. The thresholds split cleanly in two, and
 * only one half needs a metrics backend:
 *
 *  · the **"any occurrence → immediate alert"** rows (`dead_letter`,
 *    `invalid_signature`, `environment_mismatch`, `out_of_order`, `breaker.state`)
 *    are rare **events**. What they need is a human being told, not a time series.
 *  · the rate/latency rows (`intent.create.failure` > 5 %, `create.duration` p95,
 *    `pending.older_than_2h`) need aggregation, which this stack cannot do —
 *    recorded as a spec-vs-stack deviation in `specs/041-xpay-payment-gateway.md` §13.1.
 *
 * So this module turns the first half into an email, with no new dependency: the
 * payment path already owns a mailer and an `ADMIN_EMAIL`.
 *
 * Three properties matter more than the feature itself:
 *
 *  · **It never throws.** An alert about a broken payment path must not be able to
 *    break the payment path — the same rule the notification layer follows.
 *  · **It never storms.** A signature-probing attack produces hundreds of identical
 *    events; one email per metric per window is the difference between an alert and
 *    a mail-bomb. Dedupe is in-process (per pm2 instance): correct for a
 *    single-instance deployment, and stated here rather than discovered later.
 *  · **It always logs.** Every alert writes an `error`-level line carrying the §13
 *    metric name, so the event stays alertable by log match even if the mail path
 *    is down, and stays countable when a metrics backend arrives.
 */

import { sendOpsAlertEmail } from "./email.service.js";
import { describeError } from "@utils/describe-error.js";
import logger from "@utils/logger.js";

/** How long one metric stays quiet after it has been emailed. */
const DEFAULT_DEDUPE_MINUTES = 30;

/** metric name → epoch ms of the last email. In-process, on purpose (see header). */
const lastAlertAt = new Map<string, number>();

export interface OpsAlert {
  /** The §13 metric name. Doubles as the dedupe key, so it must be a known tag. */
  metric: string;
  /** One line an on-call human understands without reading code. */
  title: string;
  /** Optional context lines. Never a secret and never customer PII (§7.7). */
  details?: string[];
  /** Override the quiet period for this metric. */
  dedupeMinutes?: number;
}

/**
 * Whether this metric is outside its quiet period — and, if so, starts a new one.
 *
 * Exported because the dedupe rule is the part worth pinning by test: a regression
 * here is either silence (missed alerts) or a mail-bomb, and neither shows up in a
 * code review.
 */
export const shouldSendAlert = (
  metric: string,
  now: number = Date.now(),
  dedupeMinutes: number = DEFAULT_DEDUPE_MINUTES,
): boolean => {
  const last = lastAlertAt.get(metric);

  if (last !== undefined && now - last < dedupeMinutes * 60_000) return false;

  lastAlertAt.set(metric, now);
  return true;
};

/** Test seam: forget every quiet period. */
export const resetAlertDedupe = (): void => {
  lastAlertAt.clear();
};

const alertHtml = (alert: OpsAlert): string => `
  <!DOCTYPE html>
  <html lang="en">
  <head><meta charset="UTF-8"><title>${alert.title}</title></head>
  <body style="margin:0;padding:16px;background-color:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#333;">
    <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:8px;padding:24px 20px;">
      <h2 style="margin-top:0;font-size:19px;color:#b91c1c;">${alert.title}</h2>
      ${alert.details?.length ? `<ul>${alert.details.map((line) => `<li>${line}</li>`).join("")}</ul>` : ""}
      <p style="font-size:13px;color:#666;">
        Metric: <code>${alert.metric}</code> — see spec 041 §13. This alert repeats at most once per
        quiet period; the underlying event is also in the application log.
      </p>
    </div>
  </body>
  </html>
`;

/**
 * Emails ops about one §13 event. Safe to call from a request path: it never
 * throws and never awaits anything slow before the caller can respond (callers that
 * must not be delayed use `runDetached`).
 */
export const alertOps = async (alert: OpsAlert): Promise<void> => {
  const dedupeMinutes = alert.dedupeMinutes ?? DEFAULT_DEDUPE_MINUTES;

  if (!shouldSendAlert(alert.metric, Date.now(), dedupeMinutes)) {
    logger.info("Ops alert suppressed — inside its quiet period", {
      metric: alert.metric,
      dedupeMinutes,
    });
    return;
  }

  // Logged before the email attempt, deliberately: the log is the durable record,
  // the email is the interruption.
  logger.error(`OPS ALERT — ${alert.title}`, {
    metric: alert.metric,
    details: alert.details,
  });

  const recipient = process.env.ADMIN_EMAIL ?? "";

  if (!recipient) {
    logger.error("Ops alert not emailed — ADMIN_EMAIL is not configured", {
      metric: alert.metric,
    });
    return;
  }

  try {
    await sendOpsAlertEmail(recipient, `[IBD ops] ${alert.title}`, alertHtml(alert));
  } catch (error) {
    logger.error("Ops alert email could not be sent", {
      metric: alert.metric,
      error: describeError(error),
    });
  }
};
