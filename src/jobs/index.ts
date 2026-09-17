import cron from 'node-cron';
import logger from '@utils/logger.js';
import { abandonedCartEmailJob } from './abandoned-cart-email.job.js';
import { cleanupJob } from './cleanup.job.js';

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

  initialized = true;
  logger.info('Scheduled jobs initialized (abandoned-cart hourly, cleanup daily 2AM)');
};
