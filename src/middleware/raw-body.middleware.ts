import type { NextFunction, Request, Response } from 'express';

/**
 * Retains the raw request bytes on `req.rawBody` (Spec 041 §7.1 / H1).
 *
 * Why this exists: HMAC signatures are computed over **bytes**, but
 * `express.json()` consumes the stream and hands us a parsed object. Hashing a
 * re-serialization instead only works if the producer used byte-identical
 * serialization — and XPay's own docs and reference plugin disagree on the JSON
 * flags, so any difference (key order, spacing, unicode escaping, number
 * formatting, trailing newline) silently breaks verification.
 *
 * Designed to be passed to the parser's `verify` hook, which runs *before* the
 * body is parsed:
 *
 * ```ts
 * app.use(express.json({ verify: captureRawBody }));
 * ```
 *
 * This must be the global parser rather than an `express.raw()` on the webhook
 * route: the global parser is mounted first, so a later raw parser would receive
 * an already-consumed (empty) stream. Capturing in `verify` avoids that ordering
 * trap and keeps a single parser.
 *
 * Cost is a reference to a buffer the parser already allocated. Note the payload
 * is still bounded by the parser's `limit` — this hook cannot be used to read an
 * unbounded body into memory.
 */
export const captureRawBody = (req: Request, _res: Response, buf: Buffer): void => {
  req.rawBody = buf;
};

/**
 * Rejects an oversized body on a specific route (Spec 041 §5.3 / B6).
 *
 * The global JSON parser allows 10 MB, which is fine for receipt uploads and
 * order payloads but far too generous for a **public, unauthenticated** endpoint
 * whose documented payload is well under 4 KB. A route-scoped `express.json({
 * limit })` cannot be used here: the global parser is mounted first and has
 * already consumed the stream (§7.1), so this middleware is the practical
 * equivalent.
 *
 * Two checks, because each catches what the other misses:
 *   · `Content-Length` — rejects a large declaration before we do anything else
 *   · `req.rawBody.length` — the bytes actually received, which still bounds a
 *     chunked request that declared no length (the global parser remains the
 *     ultimate memory cap)
 */
export const enforceBodySizeLimit =
  (maxBytes: number) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const declared = Number(req.get('content-length') ?? '0');
    const received = req.rawBody?.length ?? 0;

    const tooLarge =
      (Number.isFinite(declared) && declared > maxBytes) || received > maxBytes;

    if (tooLarge) {
      res.status(413).json({
        success: false,
        message: 'Payload too large',
        error: { code: 'PAYLOAD_TOO_LARGE', details: { maxBytes } },
      });
      return;
    }

    next();
  };