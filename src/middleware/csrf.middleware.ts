import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { ForbiddenError } from '@utils/errors.js';

// ============================================
// CSRF PROTECTION MIDDLEWARE
// ============================================

const CSRF_TOKEN_LENGTH = 32;
const CSRF_SECRET = process.env.CSRF_SECRET || 'your-csrf-secret-change-in-production';

/**
 * Generate a CSRF token
 */
export const generateCsrfToken = (): string => {
  return crypto.randomBytes(CSRF_TOKEN_LENGTH).toString('hex');
};

/**
 * Sign a CSRF token with HMAC
 */
const signToken = (token: string): string => {
  const hmac = crypto.createHmac('sha256', CSRF_SECRET);
  hmac.update(token);
  return hmac.digest('hex');
};

/**
 * Verify a signed CSRF token
 */
const verifyToken = (token: string, signature: string): boolean => {
  const expectedSignature = signToken(token);
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expectedSignature)
  );
};

/**
 * Middleware to provide CSRF token (GET /csrf-token endpoint)
 */
export const provideCsrfToken = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  try {
    const token = generateCsrfToken();
    const signature = signToken(token);

    // Set token in cookie (httpOnly: false so frontend can read it)
    res.cookie('XSRF-TOKEN', token, {
      httpOnly: false, // Frontend needs to read this
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 3600000, // 1 hour
    });

    // Set signature in httpOnly cookie (frontend cannot read or modify)
    res.cookie('XSRF-SIGNATURE', signature, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 3600000, // 1 hour
    });

    res.json({
      success: true,
      csrfToken: token, // Also return in response body
      csrfSignature: signature, // Include signature for server-to-server calls
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Middleware to verify CSRF token on state-changing requests
 */
export const verifyCsrfToken = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  // Skip CSRF check for GET, HEAD, OPTIONS
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  // Get token from header (frontend should send this)
  const tokenFromHeader = req.get('X-XSRF-TOKEN');

  // Get token and signature from cookies (for same-domain requests)
  const tokenFromCookie = req.cookies['XSRF-TOKEN'];
  const signatureFromCookie = req.cookies['XSRF-SIGNATURE'];

  // Get signature from header (for cross-domain server-to-server requests)
  const signatureFromHeader = req.get('X-XSRF-SIGNATURE');

  // Validate token is present
  if (!tokenFromHeader) {
    throw new ForbiddenError('CSRF token missing');
  }

  // Determine which signature to use (header takes precedence for server-to-server)
  const signature = signatureFromHeader || signatureFromCookie;

  if (!signature) {
    throw new ForbiddenError('CSRF token missing');
  }

  // For same-domain requests, verify double-submit cookie pattern
  if (tokenFromCookie && !signatureFromHeader) {
    if (tokenFromHeader !== tokenFromCookie) {
      throw new ForbiddenError('CSRF token mismatch');
    }
  }

  // Verify signature (works for both cookie and header-based signatures)
  if (!verifyToken(tokenFromHeader, signature)) {
    throw new ForbiddenError('Invalid CSRF token');
  }

  // Token is valid, proceed
  next();
};

/**
 * Optional: Apply CSRF protection conditionally
 * Skip for certain routes or authenticated API calls
 */
export const optionalCsrfProtection = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  // Skip CSRF for authenticated requests with Authorization header
  // (JWT provides sufficient protection for authenticated requests)
  const authHeader = req.get('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return next();
  }

  // Apply CSRF protection for guest/unauthenticated requests
  return verifyCsrfToken(req, res, next);
};
