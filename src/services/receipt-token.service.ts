import crypto from 'crypto';
import { BadRequestError } from '@utils/errors.js';

/**
 * Receipt token service (Spec 023)
 *
 * Binds a pre-uploaded Cloudinary receipt asset to this backend so a client
 * cannot reference an arbitrary public ID at order creation. Token format:
 *   `${publicId}.${base64url(HMAC-SHA256(publicId))}`
 *
 * Reuses JWT_SECRET as the signing secret (single rotation point, already
 * required by config/jwt.ts at boot).
 */

const getSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET must be set for receipt token signing');
  }
  return secret;
};

const hmac = (publicId: string): string =>
  crypto.createHmac('sha256', getSecret()).update(publicId).digest('base64url');

/** Sign a Cloudinary public ID into an opaque receipt token. */
export const signReceiptToken = (publicId: string): string =>
  `${publicId}.${hmac(publicId)}`;

/**
 * Verify a receipt token and extract the public ID.
 * Timing-safe signature comparison prevents enumeration.
 */
export const verifyReceiptToken = (token: string): string => {
  const idx = token.lastIndexOf('.');
  if (idx <= 0 || idx === token.length - 1) {
    throw new BadRequestError('Receipt token invalid or expired — please re-upload your receipt');
  }

  const publicId = token.slice(0, idx);
  const signature = token.slice(idx + 1);
  const expected = hmac(publicId);

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new BadRequestError('Receipt token invalid or expired — please re-upload your receipt');
  }

  return publicId;
};

/**
 * Hash a raw token for lookup — used when tokens serve as lookup keys
 * (draft resume tokens). Not needed for receipt tokens (they are self-verifying).
 */
export const hashToken = (rawToken: string): string =>
  crypto.createHash('sha256').update(rawToken).digest('hex');

/** Generate a CSPRNG resume token (draft orders). Raw value is only shown once. */
export const generateResumeToken = (): string =>
  crypto.randomBytes(32).toString('base64url');
