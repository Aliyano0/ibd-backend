/**
 * Spec 041 §7.7 (M1, logging & PII hygiene) — what the error handler writes to the *log*.
 *
 * M1 removed `req.body`/`req.query` from this log. It also, unintentionally, left out
 * the reason a typed error was raised — and that was the motivating failure:
 * a client sent `paymentMethod: 'XPAY'`, which is not a member of the orders enum, and
 * the log said only
 *
 *     "error": "Validation failed"
 *
 * — no field, no value. The response body did carry the `[{ field, message }]`
 * details, but anyone debugging from the log had to go back to the controller or the
 * validator to find the cause. These tests pin that the log now names the field, and
 * that the details go through the same redaction as the body: a detail must not
 * become a new place for a token or an email address to land on disk.
 */

import express from 'express';
import request from 'supertest';
// In Jest's ESM mode `jest` is not a global; only hoisted `jest.mock` calls are
// transformed, so runtime helpers must be imported.
import { jest } from '@jest/globals';

// Every rejection below intentionally runs the real `errorHandler`, which logs at
// `error` level. Automock (no factory) keeps the run readable — same convention as
// `error-reference.test.ts` and `csrf.middleware.test.ts`.
jest.mock('@utils/logger.js');

import { errorHandler, notFoundHandler } from '@middleware/error.middleware.js';
import { ApiError, ValidationError } from '@utils/errors.js';
import { REDACTED } from '@utils/log-redaction.js';
import logger from '@utils/logger.js';

/**
 * The middleware under test logs through here.
 *
 * `jest.spyOn` rather than reading `mock` off the automocked logger: the automock
 * (no factory) does not replace the winston instance's methods with mock functions
 * here, so they carry no call metadata of their own. `mockReturnValue` also keeps the
 * real transport quiet, which is what the automock was for in the first place.
 */
const errorLog = jest.spyOn(logger, 'error').mockReturnValue(logger) as unknown as {
  mock: { calls: unknown[][] };
};

/** The meta object of the most recent `logger.error('Error occurred:', meta)` call. */
const lastLogMeta = (): Record<string, unknown> => {
  const calls = errorLog.mock.calls;
  expect(calls.length).toBeGreaterThan(0);

  const [message, meta] = calls[calls.length - 1] as [string, Record<string, unknown>];
  expect(message).toBe('Error occurred:');
  return meta;
};

const buildApp = () => {
  const app = express();

  app.get('/validation', () => {
    throw new ValidationError('Validation failed', [
      {
        field: 'paymentMethod',
        message: 'Payment method must be COD, BANK_TRANSFER or XPAY_ONLINE',
      },
    ]);
  });

  app.get('/sensitive-details', () => {
    throw new ApiError(402, 'AMOUNT_MISMATCH', 'We could not verify the payment amount.', {
      receiptToken: 'tok_live_1',
      customerEmail: 'ayesha@example.com',
    });
  });

  app.get('/unexpected', () => {
    throw new Error('kaboom — an internal detail');
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

describe('error-handler logging (spec 041 §7.7)', () => {
  beforeEach(() => {
    errorLog.mock.calls.length = 0;
  });

  it('names the failing field for a ValidationError', async () => {
    await request(buildApp()).get('/validation').expect(422);

    const meta = lastLogMeta();

    expect(meta.error).toBe('Validation failed');
    // The whole point: "which field?" is answerable from the log line alone
    expect(meta.details).toEqual([
      {
        field: 'paymentMethod',
        message: 'Payment method must be COD, BANK_TRANSFER or XPAY_ONLINE',
      },
    ]);
  });

  it('redacts token and PII keys inside details, exactly like the request body', async () => {
    await request(buildApp()).get('/sensitive-details').expect(402);

    const meta = lastLogMeta();

    expect(meta.details).toEqual({ receiptToken: REDACTED, customerEmail: REDACTED });
    expect(JSON.stringify(meta)).not.toContain('tok_live_1');
    expect(JSON.stringify(meta)).not.toContain('ayesha@example.com');
  });

  it('omits the key entirely for an error that carries no details', async () => {
    await request(buildApp()).get('/unexpected').expect(500);

    const meta = lastLogMeta();

    // `'details' in meta`, not `toBeUndefined()`: a plain `Error` has no details, and
    // an explicit `details: undefined` would just be noise in every 500.
    expect('details' in meta).toBe(false);
  });
});
