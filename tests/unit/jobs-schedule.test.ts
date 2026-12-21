/**
 * How the scheduled jobs are wired, not only what each part does (spec 049 §5.7). The gate that lets idle XPay sweeps skip
 * the database had its own passing tests while `jobs/index.ts` built a new gate on every tick, so it never skipped once in
 * production. Here the callbacks that `initializeJobs()` really hands to node-cron are run, with the sweeps counted.
 */
import { jest, describe, it, expect, beforeAll, beforeEach, afterAll } from "@jest/globals";

const crons: Array<{ expression: string; tick: () => void }> = [];
const job = () => jest.fn(async () => {});
const reconcile = job();
const replay = job();
const sweep = job();
const abandonedCart = job();

jest.mock("@utils/logger.js");
jest.unstable_mockModule("node-cron", () => ({
  default: {
    schedule: (expression: string, tick: () => void) => crons.push({ expression, tick }),
  },
}));
jest.unstable_mockModule("../../src/jobs/xpay-reconciliation.job.js", () => ({
  reconcileStrandedIntents: reconcile,
  replayUnprocessedNotifications: replay,
  sweepAbandonedOrders: sweep,
}));
jest.unstable_mockModule("../../src/jobs/abandoned-cart-email.job.js", () => ({
  abandonedCartEmailJob: abandonedCart,
}));
jest.unstable_mockModule("../../src/jobs/cleanup.job.js", () => ({ cleanupJob: job() }));
jest.unstable_mockModule("../../src/jobs/xpay-reconcile-report.job.js", () => ({
  sendXPayReconciliationReport: job(),
}));
jest.unstable_mockModule("../../src/jobs/ops-digest.job.js", () => ({ sendOpsDigest: job() }));
jest.unstable_mockModule("@services/review-invite.service.js", () => ({
  sendDueReviewInvites: job(),
}));
jest.unstable_mockModule("@services/deal-boundary.service.js", () => ({
  startDealBoundaryScheduler: job(),
}));

const { initializeJobs } = await import("../../src/jobs/index.js");
const { markXPayWork } = await import("@utils/xpay-work.js");

const FREQUENT = ["*/10 * * * *", "*/15 * * * *"];

/** Runs the 10- and 15-minute crons once, as node-cron would, at the given local time */
const tickAt = async (hour: number, minute: number): Promise<void> => {
  jest.setSystemTime(new Date(2026, 11, 21, hour, minute, 0));
  for (const { expression, tick } of crons) {
    if (FREQUENT.includes(expression)) tick();
  }
  // runDetached starts the task in a promise
  await new Promise((resolve) => setImmediate(resolve));
};

const sweeps = () => [reconcile, replay, sweep].map((run) => run.mock.calls.length);

describe("scheduled jobs, as they are wired", () => {
  const jobsEnabled = process.env.JOBS_ENABLED;

  beforeAll(() => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    process.env.JOBS_ENABLED = "true";
    initializeJobs();
  });

  afterAll(() => {
    jest.useRealTimers();
    process.env.JOBS_ENABLED = jobsEnabled;
  });

  beforeEach(() => {
    for (const run of [reconcile, replay, sweep, abandonedCart]) run.mockClear();
  });

  it("registers the three XPay sweeps on the 10- and 15-minute schedules", () => {
    expect(crons.filter(({ expression }) => FREQUENT.includes(expression))).toHaveLength(3);
  });

  it("checks once after a start, then leaves the database alone while there is no XPay work", async () => {
    await tickAt(9, 10);
    expect(sweeps()).toEqual([1, 1, 1]);

    for (const minute of [15, 20, 30, 40, 45, 50]) await tickAt(9, minute);
    for (const minute of [0, 10, 15, 20, 30, 40, 45, 50]) await tickAt(10, minute);
    expect(sweeps()).toEqual([1, 1, 1]);
  });

  it("still looks every six hours, in case a signal was missed", async () => {
    await tickAt(12, 0);
    expect(sweeps()).toEqual([1, 1, 1]);
    await tickAt(12, 10);
    expect(sweeps()).toEqual([1, 1, 1]);
  });

  it("goes back to every tick as soon as there is XPay work", async () => {
    jest.setSystemTime(new Date(2026, 11, 21, 13, 5, 0));
    markXPayWork();
    await tickAt(13, 10);
    await tickAt(13, 20);
    expect(sweeps()).toEqual([2, 2, 2]);
  });
});
