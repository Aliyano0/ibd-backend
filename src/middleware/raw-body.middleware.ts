import type { Request, Response } from 'express';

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