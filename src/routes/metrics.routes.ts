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
import { renderMetrics, syntheticMetrics } from '@utils/metrics.js';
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

/**
 * The token the caller presented, or '' if there is none.
 *
 * Tolerant of a lower-case scheme and stray whitespace — Prometheus-compatible scrapers differ
 * in how they write the header, and a pasted token often carries a trailing newline. Neither
 * weakens anything: the comparison is still against the full secret.
 */
const presentedToken = (req: Request): string => {
  const header = (req.get('authorization') ?? '').trim();

  const bearer = /^bearer\s+(.+)$/i.exec(header);
  if (bearer) return bearer[1]?.trim() ?? '';

  // Grafana Cloud's Metrics Endpoint offers Basic as well as Bearer, and its Bearer connection test
  // has been seen sending no header at all. For Basic, the token is the *password*; the username
  // is ignored. It is the same secret, compared the same way.
  const basic = /^basic\s+(.+)$/i.exec(header);
  if (basic) {
    const decoded = Buffer.from(basic[1]?.trim() ?? '', 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    return separator === -1 ? '' : decoded.slice(separator + 1).trim();
  }

  return '';
};

/**
 * Bearer auth shared by the scrape (GET) and the synthetic report (POST).
 *
 * Fails **closed** with a 404 when `METRICS_TOKEN` is unset, so a deployment that was never given
 * a token cannot be scraped *or* written to. 404 rather than 403 for the same reason as the
 * scrape: an unauthenticated caller learns nothing about whether the endpoint exists.
 */
const authorized = (req: Request): boolean => {
  const expected = process.env.METRICS_TOKEN ?? '';
  if (!expected) return false;

  const received = presentedToken(req);

  return Boolean(received) && tokensMatch(received, expected);
};

router.get('/', async (req: Request, res: Response): Promise<void> => {
  if (!authorized(req)) {
    // Only warn when a token was actually presented: a missing METRICS_TOKEN makes the whole
    // endpoint 404 by design, and warning on every such scrape would be pure noise.
    if (process.env.METRICS_TOKEN) {
      // Field names avoid the word "authorization": the logger redacts those, which once made
      // this line useless for diagnosing a Grafana Cloud connection. Scheme and lengths are not
      // secret (the token is fixed-length hex) and say whether a header arrived and how it differs.
      const header = (req.get('authorization') ?? '').trim();
      logger.warn('Metrics scrape rejected', {
        headerPresent: header.length > 0,
        scheme: header.split(/\s+/)[0] || 'none',
        presentedLength: presentedToken(req).length,
        expectedLength: (process.env.METRICS_TOKEN ?? '').length,
      });
    }
    if (!process.env.METRICS_TOKEN) {
      // Never configured: indistinguishable from a route that does not exist.
      res.status(404).json({ success: false, message: 'Not found' });
      return;
    }
    // Configured but credentials missing or wrong: a standard 401 challenge. Grafana Cloud's
    // Metrics Endpoint first probes the URL *without* credentials and refuses to proceed unless it
    // is told the endpoint is protected; a 404 there is reported as "did not return a valid
    // response" and the real credentials are never sent. Revealing that /metrics exists costs
    // nothing — it is a well-known path and still unreadable without the token.
    res.set('WWW-Authenticate', ['Basic realm="metrics", charset="UTF-8"', 'Bearer realm="metrics"']);
    res.status(401).json({ success: false, message: 'Unauthorized' });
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

/**
 * Record the result of an external synthetic checkout.
 *
 * The gauge lives in this process, so an external reporter (the GitHub Actions workflow in
 * 043 §6.4) cannot set it directly — a Prometheus push gateway would be a second service to
 * run, which is exactly what spec 042 removed. Instead the workflow POSTs the outcome here and
 * the value is read on the next normal scrape.
 *
 * This is the **only** write path into the metrics registry, and it is deliberately narrow:
 * same bearer token as the scrape, one fixed metric name, and the value is coerced to 0 or 1.
 * There is no route, label or metric name in the body, so nothing here can create a series.
 */
router.post('/synthetic', (req: Request, res: Response): void => {
  if (!authorized(req)) {
    res.status(404).json({ success: false, message: 'Not found' });
    return;
  }

  const success = req.body?.success;
  if (success !== true && success !== false) {
    res.status(400).json({ success: false, message: 'success must be a boolean' });
    return;
  }

  syntheticMetrics.success.set(success ? 1 : 0);

  const durationSeconds = Number(req.body?.durationSeconds);
  if (Number.isFinite(durationSeconds) && durationSeconds >= 0) {
    syntheticMetrics.duration.observe(durationSeconds);
  }

  logger.info('Synthetic checkout result recorded', {
    success,
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : undefined,
  });
  res.status(202).json({ success: true });
});

export default router;
