/**
 * Sweep failure containment (spec 041 §8.3 — the 2026-09-29 outage).
 *
 * A live card payment had just been captured when this line appeared:
 *
 *   prisma:error  Invalid `prisma.xPayPaymentAttempt.findMany()` invocation
 *                 in src/jobs/xpay-reconciliation.job.ts:62:52 — Operation has timed out
 *   [winston] Unknown logger level: { error: [PrismaClientKnownRequestError], … }
 *   unhandledRejection received. Starting graceful shutdown...
 *
 * One Neon socket timeout, in a sweep whose job is to *find* stranded payments, shut the whole
 * API down. The read that produces a sweep's work list necessarily sits outside the per-item
 * `try` — so the failure has to be contained at the sweep's boundary, and the scheduler must
 * not discard the promise (`void job()`). This suite pins both halves:
 *
 *   1. a sweep whose first database read rejects **resolves** and logs, rather than rejecting
 *      into the process-level handler;
 *   2. it counts the failure (`xpay.reconcile.errors`) instead of failing silently, and it does
 *      not retry into the same outage.
 *
 * The jobs are imported with `@config/database.js` replaced by a stub that throws the exact
 * Prisma error shape, so no database is needed for any of it.
 */

import { jest } from '@jest/globals';

// A plain `jest.mock` cannot do this job here: in this repo's ESM setup it is not hoisted
// above the test file's own static imports, so `@config/database.js` — and every module that
// imports it — would already have been evaluated against the real client before the mock ever
// registered (the same trap `tests/integration/xpay-sweeps.db.test.ts` documents for its
// `@services/*` mocks). `unstable_mockModule` plus a dynamic `import()` is the form that does
// intercept, so the job module is loaded that way below.
//
// The factory is self-contained on purpose: a mock factory runs before a module's own `const`s
// initialise, so closing over one would fail with a temporal-dead-zone ReferenceError instead
// of exercising the sweep.
jest.unstable_mockModule('@config/database.js', () => {
  /** The exact failure shape Neon produced: P1008 wrapping a driver SocketTimeout. */
  const outage = (): Promise<never> =>
    Promise.reject(
      Object.assign(
        new Error(
          '\nInvalid `prisma.xPayPaymentAttempt.findMany()` invocation in\n' +
            '/mnt/c/Study/ibd-backend/src/jobs/xpay-reconciliation.job.ts:62:52\n\n' +
            'Operation has timed out',
        ),
        {
          name: 'PrismaClientKnownRequestError',
          code: 'P1008',
          meta: {
            modelName: 'XPayPaymentAttempt',
            driverAdapterError: { name: 'DriverAdapterError', cause: { kind: 'SocketTimeout' } },
          },
        },
      ),
    );

  // The three opening reads, one per sweep, so whichever cron entry fires first meets the same
  // outage. Each is its own mock so a test can prove *that* sweep hit it.
  return {
    prisma: {
      xPayPaymentAttempt: { findMany: jest.fn(outage) },
      processedWebhookEvent: { findMany: jest.fn(outage) },
      order: { findMany: jest.fn(outage), count: jest.fn(outage) },
    },
  };
});

const { prisma } = await import('@config/database.js');
const { default: logger } = await import('@utils/logger.js');
const { xpayMetrics } = await import('@utils/metrics.js');
const {
  reconcileStrandedIntents,
  replayUnprocessedNotifications,
  sweepAbandonedOrders,
} = await import('@jobs/xpay-reconciliation.job.js');

// Cast because the imported stubs carry Prisma's delegate signatures, not Jest's.
const attemptFindMany = prisma.xPayPaymentAttempt.findMany as unknown as jest.Mock;
const ledgerFindMany = prisma.processedWebhookEvent.findMany as unknown as jest.Mock;
const orderFindMany = prisma.order.findMany as unknown as jest.Mock;

/** Sums every sample, so a label added later cannot make the assertion read the wrong one. */
const reconcileErrorCount = async (): Promise<number> =>
  (await xpayMetrics.reconcileErrors.get()).values.reduce((sum, value) => sum + value.value, 0);

describe('XPay sweep failure containment (spec 041 §8.3)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => logger);
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('resolves when the sweep cannot read the database — never rejects', async () => {
    // `await` alone is the assertion: an unhandled rejection here is what took the API
    // down, and `await expect(...).resolves` fails the test if the promise rejects.
    await expect(reconcileStrandedIntents()).resolves.toBeUndefined();
    await expect(replayUnprocessedNotifications()).resolves.toBeUndefined();
    await expect(sweepAbandonedOrders()).resolves.toBeUndefined();

    // Each sweep really met the outage on its own opening read — otherwise the three
    // assertions above would pass on a sweep that had simply returned early.
    expect(attemptFindMany).toHaveBeenCalledTimes(1);
    expect(ledgerFindMany).toHaveBeenCalledTimes(1);
    expect(orderFindMany).toHaveBeenCalledTimes(1);
  });

  it('logs the abort with the error and counts it, so a silent outage is impossible', async () => {
    await reconcileStrandedIntents();

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('aborted'),
      expect.objectContaining({ error: expect.anything() }),
    );
  });

  it('counts every aborted cycle in xpay.reconcile.errors', async () => {
    const before = await reconcileErrorCount();

    await reconcileStrandedIntents();
    await reconcileStrandedIntents();

    expect((await reconcileErrorCount()) - before).toBe(2);
  });

  it('does not retry inside the cycle — one failure costs exactly one attempt', async () => {
    attemptFindMany.mockClear();
    await reconcileStrandedIntents();

    expect(attemptFindMany).toHaveBeenCalledTimes(1);
  });
});