/**
 * Logger credential-redaction tests (spec 041 §7.7 — finding A3, enforcement #2).
 *
 * This suite asserts the **logger's backstop**, which is the second of two
 * independent layers:
 *
 *   1. `xpaySanitizeError()` — an allow-list applied where the axios error is
 *      caught, so the raw error is never logged or stored at all
 *      (see tests/unit/xpay-client.test.ts)
 *   2. this one — a broad key scrub inside `utils/logger.ts`, so that a careless
 *      `logger.error('…', { error })` **anywhere** in the codebase still cannot
 *      write a gateway credential to disk.
 *
 * Layer 2 was broken until this test existed: the key pattern's `api_?key`
 * alternative accepted only an underscore, so `x-api-key` (hyphenated, exactly
 * how axios stores headers in `error.config.headers`) matched nothing and the
 * API key was written in plaintext while the adjacent `x-signature` was
 * scrubbed — a scrub that looked like it was working.
 *
 * Note the deliberate scope: this layer covers *credentials*. Customer PII in a
 * serialized request body is not "secret"-shaped and is handled by the two
 * boundary layers instead (`xpaySanitizeError`, and M1's `redactForLogs`).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Must be set before the logger module is first imported — it reads this at load.
const LOG_DIR = path.join(os.tmpdir(), 'ibd-logger-redaction-test');
process.env.LOG_FILE_PATH = LOG_DIR;

const API_KEY = 'xpay_sk_test_SECRETKEY123';
const SIGNATURE = 'SIGNATUREABC123';

const readAllLogs = (): string => {
  if (!fs.existsSync(LOG_DIR)) return '';
  return fs
    .readdirSync(LOG_DIR)
    .map((file) => fs.readFileSync(path.join(LOG_DIR, file), 'utf8'))
    .join('\n');
};

describe('logger credential redaction (spec 041 A3 enforcement #2)', () => {
  beforeAll(() => {
    fs.rmSync(LOG_DIR, { recursive: true, force: true });
  });

  afterAll(() => {
    fs.rmSync(LOG_DIR, { recursive: true, force: true });
  });

  it('scrubs the credentials axios attaches to its errors', async () => {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const logger = (await import('@utils/logger.js')).default;

    const headers = {
      'x-api-key': API_KEY,
      'x-signature': SIGNATURE,
      'x-account-id': 'acct-1',
    };

    const error = Object.assign(new Error('Request failed with status code 401'), {
      name: 'AxiosError',
      code: 'ERR_BAD_REQUEST',
      config: { method: 'post', headers, data: '{"amount":500}' },
      request: { _body: '{"amount":500}' },
      response: {
        status: 401,
        data: { responseStatus: 'INVALID_SIGNATURE', message: 'Invalid signature' },
        config: { headers },
      },
    });

    logger.error('raw axios error', { error });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const content = readAllLogs();

    // Proves the log file was actually written — without this the two negative
    // assertions below could pass vacuously.
    expect(content).toContain('[REDACTED]');
    expect(content).not.toContain(API_KEY);
    expect(content).not.toContain(SIGNATURE);
  }, 10_000);

  it('scrubs the alternative spellings of the same header', async () => {
    const logger = (await import('@utils/logger.js')).default;

    // NOTE: deliberately no `rmSync` here. Winston holds the log file open, so
    // deleting the directory mid-suite leaves it writing to the unlinked inode
    // and the re-created directory reads back empty — which makes the assertions
    // below pass or fail for the wrong reason.
    const altKey = 'xpay_sk_test_ALTKEY456';

    logger.error('spellings', {
      a: { x_api_key: altKey },
      b: { 'X-Api-Key': altKey },
      c: { apiKey: altKey },
      d: { authorization: `Bearer ${altKey}` },
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const content = readAllLogs();
    expect(content).toContain('[REDACTED]');
    expect(content).not.toContain(altKey);
  }, 10_000);

  it('scrubs header shapes that have no keys to match', async () => {
    const logger = (await import('@utils/logger.js')).default;

    // These two leaked before array handling was added: key-based redaction
    // cannot see a header expressed as an array value, and `req.rawHeaders` is
    // the most natural thing to log when debugging a webhook.
    const pairKey = 'xpay_sk_test_PAIRKEY789';
    const rawKey = 'xpay_sk_test_RAWKEY789';

    logger.error('pairs', { headers: [{ name: 'x-api-key', value: pairKey }] });
    logger.error('rawHeaders', { rawHeaders: ['x-api-key', rawKey, 'host', 'example.test'] });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const content = readAllLogs();
    expect(content).toContain('example.test'); // the harmless pair is still readable
    expect(content).not.toContain(pairKey);
    expect(content).not.toContain(rawKey);
  }, 10_000);

  it('scrubs the key when it is interpolated into a bare message string', async () => {
    const logger = (await import('@utils/logger.js')).default;

    // No key name is involved at all here, so only a value-shape rule can help.
    const interpolated = 'xpay_sk_test_INTERPOLATED321';
    logger.error(`XPay rejected the request, using key ${interpolated}`);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(readAllLogs()).not.toContain(interpolated);
  }, 10_000);
});