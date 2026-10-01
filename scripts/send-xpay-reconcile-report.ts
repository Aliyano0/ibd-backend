/**
 * Runs the D5 daily money-reconciliation report immediately (spec 041 §12.7).
 *
 * The job normally runs at 03:00 Asia/Karachi from `src/jobs/index.ts`. This script runs the
 * same code path on demand — useful after a change to the queries, to prove the mail path, or
 * to get today's report early.
 *
 *   cd ibd-backend
 *   npx tsx scripts/send-xpay-reconcile-report.ts
 *
 * **It does not clear `XPayReconcileReportMissing`.** The counter that rule reads
 * (`xpay_reconcile_report_sent_total`) lives in the *API process's* registry — the registry is
 * per process (spec §13.1) — so incrementing it from this script is invisible to Prometheus,
 * which only ever scrapes the API. The alert clears when the API itself runs the report: the
 * scheduled 03:00 run, with the app up and being scraped.
 *
 * Unlike the digest, this one reads the database (payments, the webhook ledger, the email
 * log), so it connects and disconnects explicitly — the API's own lifecycle normally owns
 * that. It really sends to `XPAY_RECONCILE_REPORT_RECIPIENTS`, falling back to `ADMIN_EMAIL`.
 */

import "dotenv/config";
import DatabaseClient from "../src/config/database.js";
import { sendXPayReconciliationReport } from "../src/jobs/xpay-reconcile-report.job.js";
import logger from "../src/utils/logger.js";

logger.info(
  "[XPayReport] Manual run requested (scripts/send-xpay-reconcile-report.ts)",
);

await DatabaseClient.connect();

try {
  await sendXPayReconciliationReport();
} finally {
  await DatabaseClient.disconnect();
}
