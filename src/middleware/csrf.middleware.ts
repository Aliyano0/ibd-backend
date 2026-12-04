import type { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { ForbiddenError } from "@utils/errors.js";
import { verifyAccessToken } from "@config/jwt.js";

// ============================================
// CSRF PROTECTION MIDDLEWARE
// ============================================

const CSRF_TOKEN_LENGTH = 32;
const MIN_CSRF_SECRET_LENGTH = 32;

/**
 * H2 (Spec 041 §7.2) — fail fast; never fall back to a shared literal.
 *
 * This previously read `process.env.CSRF_SECRET || 'your-csrf-secret-change-in-
 * production'`. That literal is public (it lives in this repository), so any
 * deploy where `CSRF_SECRET` was missing would sign every guest-checkout token
 * with a known value — making CSRF universally forgeable. The blast radius is
 * not theoretical: forged guest orders, forged receipt uploads, and (once XPay
 * lands) forged PaymentIntent creation against our merchant account.
 *
 * A crash at boot is the safe failure mode: the secret is configured in local
 * and production, so this can only fire on a genuine misconfiguration — exactly
 * when we want the deploy to fail loudly instead of quietly serving a checkout
 * that any attacker can forge.
 */
const CSRF_SECRET = process.env.CSRF_SECRET;

if (!CSRF_SECRET || CSRF_SECRET.length < MIN_CSRF_SECRET_LENGTH) {
  throw new Error(
    "CRITICAL SECURITY ERROR: CSRF_SECRET must be set and at least " +
      `${MIN_CSRF_SECRET_LENGTH} characters long. ` +
      "Application cannot start without a secure CSRF secret.",
  );
}

/**
 * Generate a CSRF token
 */
export const generateCsrfToken = (): string => {
  return crypto.randomBytes(CSRF_TOKEN_LENGTH).toString("hex");
};

/**
 * Sign a CSRF token with HMAC
 */
const signToken = (token: string): string => {
  const hmac = crypto.createHmac("sha256", CSRF_SECRET);
  hmac.update(token);
  return hmac.digest("hex");
};

/**
 * Verify a signed CSRF token
 */
const verifyToken = (token: string, signature: string): boolean => {
  const expectedSignature = signToken(token);

  // M3 (Spec 041 §7.2): `timingSafeEqual` throws RangeError when the buffers
  // differ in length, so a truncated/garbage signature produced a 500 instead
  // of a clean 403 — and the thrown-vs-returned difference acted as a length
  // oracle for the expected signature. Reject mismatched lengths first; the
  // comparison itself stays constant-time for equal lengths.
  if (signature.length !== expectedSignature.length) {
    return false;
  }

  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
};

/**
 * Middleware to provide CSRF token (GET /csrf-token endpoint)
 */
export const provideCsrfToken = (_req: Request, res: Response, next: NextFunction): void => {
  try {
    const token = generateCsrfToken();
    const signature = signToken(token);

    // Set token in cookie (httpOnly: false so frontend can read it)
    res.cookie("XSRF-TOKEN", token, {
      httpOnly: false, // Frontend needs to read this
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 3600000, // 1 hour
    });

    // Set signature in httpOnly cookie (frontend cannot read or modify)
    res.cookie("XSRF-SIGNATURE", signature, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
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
export const verifyCsrfToken = (req: Request, _res: Response, next: NextFunction): void => {
  // Skip CSRF check for GET, HEAD, OPTIONS
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    return next();
  }

  // Get token from header (frontend should send this)
  const tokenFromHeader = req.get("X-XSRF-TOKEN");

  // Get token and signature from cookies (for same-domain requests)
  const cookies = req.cookies as Record<string, string | undefined>;
  const tokenFromCookie = cookies["XSRF-TOKEN"];
  const signatureFromCookie = cookies["XSRF-SIGNATURE"];

  // Get signature from header (for cross-domain server-to-server requests)
  const signatureFromHeader = req.get("X-XSRF-SIGNATURE");

  // Validate token is present
  if (!tokenFromHeader) {
    throw new ForbiddenError("CSRF token missing");
  }

  // Determine which signature to use (header takes precedence for server-to-server)
  const signature = signatureFromHeader || signatureFromCookie;

  if (!signature) {
    throw new ForbiddenError("CSRF token missing");
  }

  // For same-domain requests, verify double-submit cookie pattern
  if (tokenFromCookie && !signatureFromHeader) {
    if (tokenFromHeader !== tokenFromCookie) {
      throw new ForbiddenError("CSRF token mismatch");
    }
  }

  // Verify signature (works for both cookie and header-based signatures)
  if (!verifyToken(tokenFromHeader, signature)) {
    throw new ForbiddenError("Invalid CSRF token");
  }

  // Token is valid, proceed
  next();
};

/**
 * Optional: Apply CSRF protection conditionally
 * Skip for certain routes or authenticated API calls
 */
export const optionalCsrfProtection = (req: Request, res: Response, next: NextFunction): void => {
  // Spec 053 §7: a bearer header only bypasses CSRF if it actually verifies.
  // Previously any `Bearer …` string skipped the check, so a bot could send a
  // forged header and reach a guest endpoint without a CSRF token.
  const authHeader = req.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    try {
      verifyAccessToken(authHeader.substring(7));
      return next();
    } catch {
      // Fall through to the normal CSRF check for an invalid or expired token.
    }
  }

  // Apply CSRF protection for guest/unauthenticated requests
  return verifyCsrfToken(req, res, next);
};
