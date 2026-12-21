import cron from "node-cron";
import { runDetached } from "@utils/detached.js";
import { withJobMetrics } from "@utils/job-metrics.js";
import { gateXPaySweep } from "@utils/xpay-work.js";
import logger from "@utils/logger.js";
import { abandonedCartEmailJob } from "./abandoned-cart-email.job.js";
import { cleanupJob } from "./cleanup.job.js";
import {
  reconcileStrandedIntents,
  replayUnprocessedNotifications,
  sweepAbandonedOrders,
} from "./xpay-reconciliation.job.js";
import { sendXPayReconciliationReport } from "./xpay-reconcile-report.job.js";
import { sendOpsDigest } from "./ops-digest.job.js";
import { sendDueReviewInvites } from "@services/review-invite.service.js";
import { startDealBoundaryScheduler } from "@services/deal-boundary.service.js";

/**
 * Scheduled jobs (Spec 023)
 *
 * initializeJobs() is idempotent per process — a module flag guards against
 * double registration (dev hot-reload, multiple worker forks in one process).
 * Jobs only fire when the scheduler is enabled (JOBS_ENABLED=false disables
 * them, e.g. during rollbacks or migration windows).
 *
 * **Every task is registered through `runDetached`** (spec 041 §8.3). A bare `void job()`
 * discards the promise, so a rejected job becomes an *unhandled* rejection — and this
 * process answers one of those with a graceful shutdown. That is exactly how a
 * `P1008 SocketTimeout` on one sweep's opening `findMany` took the whole API down on
 * 2026-09-29 while a payment was in flight. `runDetached` converts the throw into a logged
 * failure, so background work cannot be fatal to the request path.
 */

let initialized = false;

export const initializeJobs = (): void => {
  if (initialized) {
    return;
  }

  if (process.env.JOBS_ENABLED === "false") {
    logger.info("Scheduled jobs disabled via JOBS_ENABLED=false");
    initialized = true; // don't retry on subsequent calls
    return;
  }

  // Every job below is wrapped in `withJobMetrics` (spec 043 §4) so each run records an outcome
  // and each *success* refreshes `ibd_job_last_success_timestamp_seconds`. That gauge is what the
  // `IBDJobNotRunning` rules read: six of these seven crons previously had no absence alert at
  // all, and a cron that stops firing is silent, total and permanent.
  //
  // `withJobMetrics` re-throws after counting, so `runDetached` below still sees the failure —
  // the count never replaces the log.

  // Abandoned cart recovery emails — every 3 hours, on the hour (spec 049 §5). Drafts only become
  // eligible 6 h after their last edit, so an hourly poll mostly found nothing while holding the Neon
  // compute awake; 3 h delays an email by at most 3 h. 00/06/12/18 coincide with the XPay idle checks.
  cron.schedule("0 */3 * * *", () => {
    runDetached(
      "job.abandoned-cart-email",
      withJobMetrics("abandoned-cart-email", abandonedCartEmailJob),
    );
  });

  // Cleanup (expired drafts + orphan tmp receipts) — daily at 2 AM
  cron.schedule("0 2 * * *", () => {
    runDetached("job.cleanup", withJobMetrics("cleanup", cleanupJob));
  });

  // Review invites (spec 056 §5) — daily at 10:00 Pakistan time. The job itself no-ops while the
  // feature switch is off; missed days are caught up by the next run's due query.
  cron.schedule(
    "0 10 * * *",
    () => {
      runDetached(
        "job.review-invites",
        withJobMetrics("review-invites", async () => {
          await sendDueReviewInvites();
        }),
      );
    },
    { timezone: "Asia/Karachi" },
  );

  // ── XPay reconciliation (Spec 041 §8.3) ───────────────────────────────
  //
  // The three sweeps below are wrapped in `gateXPaySweep` (spec 049 §5): the cron still fires on
  // schedule, but a tick with no possible XPay work returns before querying, so an idle or
  // not-yet-live XPay no longer keeps the Neon compute awake around the clock.
  //
  // Each gate is built **once, here**, and never inside a cron callback: it remembers that it has already run since
  // boot. Built per tick, every tick was a "first tick" and queried (spec 049 §5.7; `jobs-schedule.test.ts` guards it).
  const reconcileIntents = gateXPaySweep("reconcile-intents", reconcileStrandedIntents);
  const replayNotifications = gateXPaySweep("replay-notifications", replayUnprocessedNotifications);
  const sweepAbandoned = gateXPaySweep("sweep-abandoned", sweepAbandonedOrders);

  // XPay documents no webhook ordering or delivery guarantee, so these sweeps are
  // what make a lost notification survivable. Separate schedules because they
  // answer different questions and cost different amounts of provider traffic.
  //
  // All are bounded per run and breaker-aware: when XPay is unavailable they skip
  // and try next cycle rather than retrying into an outage.

  // Lost-webhook safety net: resolve attempts left non-terminal.
  cron.schedule("*/10 * * * *", () => {
    runDetached(
      "job.xpay.reconcile-intents",
      withJobMetrics("xpay.reconcile-intents", reconcileIntents),
    );
  });

  // Replay ledger rows that were accepted but never applied (the ledger is our
  // dead-letter queue).
  cron.schedule("*/15 * * * *", () => {
    runDetached(
      "job.xpay.replay-notifications",
      withJobMetrics("xpay.replay-notifications", replayNotifications),
    );
  });

  // Close orders nobody is going to pay, and release their stock.
  cron.schedule("*/15 * * * *", () => {
    runDetached("job.xpay.sweep-abandoned", withJobMetrics("xpay.sweep-abandoned", sweepAbandoned));
  });

  // D5 — daily money-reconciliation digest (Spec 041 §12.7). After the 2 AM
  // cleanup so its numbers reflect the night's retention work.
  cron.schedule("0 3 * * *", () => {
    runDetached(
      "job.xpay.reconcile-report",
      withJobMetrics("xpay.reconcile-report", sendXPayReconciliationReport),
    );
  });

  // Spec 041 §13 — the daily *monitoring* digest: one email describing what is standing
  // (firing and pending), the three derived gauges and the last 24 h of counters. Shares the
  // idle 3 AM window with the D5 report, offset by five minutes on purpose: the digest reports
  // `increase(xpay_reconcile_report_sent_total[24h])`, so running after the report makes that
  // number deterministic ("1", the report that just went out) instead of a race.
  //
  // It is deliberately the *state*-based counterpart to Alertmanager's event-based emails —
  // see src/jobs/ops-digest.job.ts and monitoring/ARCHITECTURE.md §7.
  //
  // **Paused while the monitoring stack is unwired** (spec 041 changelog 2.2g). The schedule
  // below still exists so re-wiring is a one-variable change, but the job itself no-ops unless
  // `OPS_DIGEST_ENABLED=true` — otherwise a deployment with no Prometheus would email
  // "monitoring unreachable" every morning at 03:05.
  cron.schedule("5 3 * * *", () => {
    runDetached("job.ops-digest", withJobMetrics("ops-digest", sendOpsDigest));
  });

  // Spec 057 §7.3: catch up on deal boundaries missed while down, then wait for the next one. Not a cron: it
  // sleeps until the next start or end and queries the database only then.
  runDetached("job.deal-boundary-start", startDealBoundaryScheduler);

  initialized = true;
  logger.info(
    "Scheduled jobs initialized (abandoned-cart every 3h, cleanup daily 2AM, XPay reconcile 10m/replay 15m/sweep 15m, XPay report daily 3AM, monitoring digest daily 3:05AM)",
  );
};
