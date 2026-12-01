/**
 * Scheduled-job heartbeat (spec 043 §4).
 *
 * **The gap this closes.**  Six crons run from `jobs/index.ts` and only the XPay report had an
 * absence alert. `xpay_reconcile_errors_total` counts *failures*; it says nothing when a cron
 * **never fires** — and a cron that stops firing is silent, total and permanent. A stopped
 * `cleanup` job is disk growth nobody notices for weeks.
 *
 * Two instruments per job, and one rule template (`monitoring/prometheus/alert-rules.yml`):
 *
 *   ibd_job_runs_total{job, result}                   — did it run, and how did it go
 *   ibd_job_last_success_timestamp_seconds{job}       — when did it last *succeed*
 *
 * The gauge is the one that matters. A counter cannot express "nothing has happened for six
 * hours", which is exactly the failing state — the same reason the two derived gauges in
 * `metrics.ts` are computed on scrape rather than pushed.
 *
 * **6 jobs x 2 results + 6 gauges = 18 series** against a 10,000 free-tier budget (043 §2).
 * Only label sets that actually occur materialise, so the real figure is ~12.
 *
 * `result="skipped"` is emitted deliberately: `JOBS_ENABLED=false` is how the scheduler is
 * switched off, and these rules should say "the scheduler is off" plainly rather than
 * reporting unhealthy forever.
 *
 * **No job body is modified** — `withJobMetrics` wraps the callback in `jobs/index.ts`.
 */

import { Gauge, Counter } from "@prometheus-io/client";
import { metricsRegistry } from "@utils/metrics.js";

const jobRuns = new Counter({
  name: "ibd_job_runs_total",
  help: "Scheduled job runs by outcome (success | error | skipped)",
  labelNames: ["task", "result"],
  registers: [metricsRegistry],
});

const jobLastSuccess = new Gauge({
  name: "ibd_job_last_success_timestamp_seconds",
  help: "Unix time of the last successful run — 0 if this process has never seen one succeed",
  labelNames: ["task"],
  registers: [metricsRegistry],
});

/** Every job `jobs/index.ts` registers. Used to pre-create the label-less gauge child. */
export const KNOWN_JOBS = [
  "abandoned-cart-email",
  "cleanup",
  "xpay.reconcile-intents",
  "xpay.replay-notifications",
  "xpay.sweep-abandoned",
  "xpay.reconcile-report",
  "ops-digest",
  // Spec 056 §5 — daily review-invite send.
  "review-invites",
] as const;

export type JobName = (typeof KNOWN_JOBS)[number];

/** Narrowing for a `result` that came from a caller rather than a literal union. */
const isKnownResult = (value: string): value is "success" | "error" | "skipped" =>
  value === "success" || value === "error" || value === "skipped";

/**
 * Wrap a job callback so every run records an outcome, and so a *successful* run refreshes the
 * freshness gauge.
 *
 * The error is **re-thrown** after being counted. A silent swallow here would be the worst
 * possible bug in this file: the job would look healthy to the metrics while quietly never
 * completing. `runDetached` (spec 041 §8.3) is what turns the re-throw into a logged,
 * non-fatal failure.
 */
export const withJobMetrics =
  <T>(job: JobName, run: () => Promise<T>) =>
  async (): Promise<T> => {
    try {
      const result = await run();
      jobRuns.inc({ task: job, result: "success" });
      jobLastSuccess.set({ task: job }, Date.now() / 1000);
      return result;
    } catch (error) {
      jobRuns.inc({ task: job, result: "error" });
      throw error;
    }
  };

/**
 * Record that a job was *not attempted* — an intentional skip such as a breaker being open, or
 * a feature flag disabling the run.
 *
 * A skip is **not** a success and deliberately does **not** touch the freshness gauge: if a job
 * skips forever, the absence alert must still fire. That asymmetry is the point.
 */
export const recordJobSkipped = (job: JobName): void => {
  jobRuns.inc({ task: job, result: "skipped" });
};

/** Exposed for the synthetic-checkout test path and for tests. */
export const jobMetrics = { jobRuns, jobLastSuccess, isKnownResult };
