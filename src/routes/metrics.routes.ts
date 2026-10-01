/**
 * `GET /metrics` — the Prometheus scrape endpoint (spec 041 §13).
 *
 * **Not part of the public API.** Grafana Cloud's scrape job sends
 * `Authorization: Bearer <METRICS_TOKEN>`; anything else gets **404**, not 403 — an
 * unauthenticated caller learns nothing about whether the endpoint exists, the same
 * reasoning as the H3 fail-closed rule for webhooks.
 *
 * Fail closed on a missing token: with `METRICS_TOKEN` unset the route is *off*, so a
 * deployment that was never given one cannot accidentally publish heap sizes,
 * event-loop lag, order counts and payment volumes to the internet.
 *
 * Mounted at `/metrics`, **outside** `/api/v1`: a scrape is neither a user request nor
 * a CSRF-protected write, so the global API limiter and the CSRF layer must not apply.
 */

import { Router } from 'express';
import type { Request, Response } from 'express';
import { renderMetrics } from '@utils/metrics.js';
import { describeError } from '@utils/describe-error.js';
import logger from '@utils/logger.js';

const router = Router();

/** Byte-by-byte comparison so a wrong token cannot be narrowed down by timing. */
const tokensMatch = (received: string, expected: string): boolean => {
  if (received.length !== expected.length) return false;

  let difference = 0;
  for (let index = 0; index < received.length; index += 1) {
    difference |= received.charCodeAt(index) ^ expected.charCodeAt(index);
  }

  return difference === 0;
};

router.get('/', async (req: Request, res: Response): Promise<void> => {
  const expected = process.env.METRICS_TOKEN ?? '';

  if (!expected) {
    res.status(404).json({ success: false, message: 'Not found' });
    return;
  }

  const header = req.get('authorization') ?? '';
  const received = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';

  if (!received || !tokensMatch(received, expected)) {
    logger.warn('Metrics scrape rejected', { hasAuthorizationHeader: Boolean(header) });
    res.status(404).json({ success: false, message: 'Not found' });
    return;
  }

  try {
    const { contentType, body } = await renderMetrics();
    res.set('Content-Type', contentType);
    res.status(200).send(body);
  } catch (error) {
    // Authenticated caller, so a plain 500 is correct: the scraper should retry, and
    // Grafana Cloud surfaces a failing scrape as `up == 0`.
    logger.error('Metrics scrape failed', { error: describeError(error) });
    res.status(500).json({ success: false, message: 'Metrics unavailable' });
  }
});

export default router;
