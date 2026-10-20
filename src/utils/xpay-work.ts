/**
 * Lets the XPay sweeps stay off the database when there is nothing for them to sweep.
 *
 * The three sweeps (`jobs/xpay-reconciliation.job.ts`) run every 10–15 minutes and each opens with
 * a query. On Neon's free plan that is enough to keep the compute awake about two thirds of the
 * day — including the whole time XPay is not live and the answer is always "nothing to do"
 * (spec 049 §5).
 *
 * They must not simply follow `XPAY_ENABLED`: that is the kill switch, and after a rollback there
 * can still be real payments in flight that only a sweep will repair. So the question asked here is
 * not "is XPay on?" but "could there be XPay work?" — answered from what this process has seen:
 *
 *  · an XPay order was placed, an intent was attempted, or a webhook arrived — work *created*;
 *  · a sweep found rows to process — work *remaining* (this is what keeps a backlog, or an open
 *    breaker, on the fast schedule until it drains).
 *
 * Work stays "possible" for `XPAY_ORDER_ABANDON_HOURS + 1 h` after the last signal, because that is
 * how long an order can wait before the abandoned-order sweep is the thing that closes it. Past that
 * window an idle process still checks at 00:00, 06:00, 12:00 and 18:00 server time (the hourly
 * abandoned-cart job runs at :00 too, so the checks share a wake-up) and once on the first tick
 * after boot, so a missed signal costs hours, never correctness.
 */

import { XPAY_CONFIG } from '@config/xpay.js';
import logger from '@utils/logger.js';

const IDLE_CHECK_EVERY_HOURS = 6;

let lastWorkAt = 0;

/** Something XPay-related exists or happened. Cheap — a timestamp — so call it freely. */
export const markXPayWork = (): void => {
  lastWorkAt = Date.now();
};

const workIsPossible = (): boolean =>
  Date.now() - lastWorkAt < (XPAY_CONFIG.orderAbandonHours + 1) * 3_600_000;

const idleCheckIsDue = (now: Date): boolean =>
  now.getMinutes() === 0 && now.getHours() % IDLE_CHECK_EVERY_HOURS === 0;

/**
 * Wraps a sweep so a tick with no possible work returns without touching the database.
 *
 * The skip **returns normally**: the cron still fires and the tick still counts as a healthy run
 * for `ibd_job_last_success_timestamp_seconds`, so the `IBDXPay*JobNotRunning` alerts keep meaning
 * "the schedule stopped", not "there was nothing to do".
 */
export const gateXPaySweep = (name: string, sweep: () => Promise<void>): (() => Promise<void>) => {
  let ranSinceBoot = false;

  return async (): Promise<void> => {
    if (ranSinceBoot && !workIsPossible() && !idleCheckIsDue(new Date())) {
      logger.debug(`[XPayReconcile] ${name}: no XPay activity recently — tick skipped`);
      return;
    }

    ranSinceBoot = true;
    await sweep();
  };
};
