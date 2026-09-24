import cron from 'node-cron';
import logger from '@utils/logger.js';
import { abandonedCartEmailJob } from './abandoned-cart-email.job.js';
import { cleanupJob } from './cleanup.job.js';
import {
  reconcileStrandedIntents,
  replayUnprocessedNotifications,
  sweepAbandonedOrders,
} from './xpay-reconciliation.job.js';
import { sendXPayReconciliationReport } from './xpay-reconcile-report.job.js';

/**
 * Scheduled jobs (Spec 023)
 *
 * initializeJobs() is idempotent per process — a module flag guards against
 * double registration (dev hot-reload, multiple worker forks in one process).
 * Jobs only fire when the scheduler is enabled (JOBS_ENABLED=false disables
 * them, e.g. during rollbacks or migration windows).
 */

let initialized = false;

export const initializeJobs = (): void => {
  if (initialized) {
    return;
  }

  if (process.env.JOBS_ENABLED === 'false') {
    logger.info('Scheduled jobs disabled via JOBS_ENABLED=false');
    initialized = true; // don't retry on subsequent calls
    return;
  }

  // Abandoned cart recovery emails — every hour
  cron.schedule('0 * * * *', () => {
    void abandonedCartEmailJob();
  });

  // Cleanup (expired drafts + orphan tmp receipts) — daily at 2 AM
  cron.schedule('0 2 * * *', () => {
    void cleanupJob();
  });

  // ── XPay reconciliation (Spec 041 §8.3) ───────────────────────────────
  // XPay documents no webhook ordering or delivery guarantee, so these sweeps are
  // what make a lost notification survivable. Separate schedules because they
  // answer different questions and cost different amounts of provider traffic.
  //
  // All are bounded per run and breaker-aware: when XPay is unavailable they skip
  // and try next cycle rather than retrying into an outage.

  // Lost-webhook safety net: resolve attempts left non-terminal.
  cron.schedule('*/10 * * * *', () => {
    void reconcileStrandedIntents();
  });

  // Replay ledger rows that were accepted but never applied (the ledger is our
  // dead-letter queue).
  cron.schedule('*/15 * * * *', () => {
    void replayUnprocessedNotifications();
  });

  // Close orders nobody is going to pay, and release their stock.
  cron.schedule('*/15 * * * *', () => {
    void sweepAbandonedOrders();
  });

  // D5 — daily money-reconciliation digest (Spec 041 §12.7). After the 2 AM
  // cleanup so its numbers reflect the night's retention work.
  cron.schedule('0 3 * * *', () => {
    void sendXPayReconciliationReport();
  });

  initialized = true;
  logger.info(
    'Scheduled jobs initialized (abandoned-cart hourly, cleanup daily 2AM, XPay reconcile 10m/replay 15m/sweep 15m, XPay report daily 3AM)',
  );
};
