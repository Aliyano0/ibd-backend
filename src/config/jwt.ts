import { randomUUID } from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import type { AuthUser } from "@/src/types/express.js";
import type { UserRole } from "@/src/types/common.types.js";
import { UnauthorizedError } from "@utils/errors.js";
import { TOKEN_EXPIRY } from "@utils/constants.js";

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;

if (!JWT_SECRET || !JWT_REFRESH_SECRET) {
  throw new Error(
    "CRITICAL SECURITY ERROR: JWT_SECRET and JWT_REFRESH_SECRET environment variables must be set. " +
      "Application cannot start without secure JWT secrets.",
  );
}

interface TokenPayload {
  userId: string;
  email: string;
  role: string;
  /** Spec 053 §3: token version. Tokens made before this field existed count as 0. */
  tv?: number;
  /** Spec 071: id of the login's `sessions` row, so logging out ends the access token too. */
  sid?: string;
}

/**
 * Generate access token (short-lived)
 */
export const generateAccessToken = (user: AuthUser): string => {
  const payload: TokenPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    tv: user.tokenVersion ?? 0,
    ...(user.sessionId ? { sid: user.sessionId } : {}),
  };

  return jwt.sign(payload, JWT_SECRET, {
    expiresIn: process.env.JWT_ACCESS_TOKEN_EXPIRY || TOKEN_EXPIRY.ACCESS_TOKEN,
  } as SignOptions);
};

/**
 * Generate refresh token (long-lived). `lifetimeMs` replaces the usual lifetime.
 */
export const generateRefreshToken = (user: AuthUser, lifetimeMs?: number): string => {
  const payload: TokenPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    tv: user.tokenVersion ?? 0,
    ...(user.sessionId ? { sid: user.sessionId } : {}),
  };

  // Spec 061 §9 D3: a random id, so two sign-ins in the same second give two different tokens. Without it the
  // token held only the user and a time in whole seconds, and the second session's unique hash answered 409.
  // Older tokens have no `jti` and still verify: nothing reads it back.
  return jwt.sign(payload, JWT_REFRESH_SECRET, {
    expiresIn: lifetimeMs
      ? Math.floor(lifetimeMs / 1000)
      : process.env.JWT_REFRESH_TOKEN_EXPIRY || TOKEN_EXPIRY.REFRESH_TOKEN,
    jwtid: randomUUID(),
  } as SignOptions);
};

/**
 * Verify access token
 */
export const verifyAccessToken = (token: string): AuthUser => {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as TokenPayload;

    return {
      id: decoded.userId,
      email: decoded.email,
      role: decoded.role as UserRole,
      tokenVersion: decoded.tv ?? 0,
      ...(decoded.sid ? { sessionId: decoded.sid } : {}),
    };
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError("Token expired", "TOKEN_EXPIRED");
    }
    throw new UnauthorizedError("Invalid token", "TOKEN_INVALID");
  }
};

/**
 * Verify refresh token
 */
export const verifyRefreshToken = (token: string): AuthUser => {
  try {
    const decoded = jwt.verify(token, JWT_REFRESH_SECRET) as TokenPayload;

    return {
      id: decoded.userId,
      email: decoded.email,
      role: decoded.role as UserRole,
      tokenVersion: decoded.tv ?? 0,
    };
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError("Refresh token expired", "TOKEN_EXPIRED");
    }
    throw new UnauthorizedError("Invalid refresh token", "TOKEN_INVALID");
  }
};

/**
 * A replacement refresh token (spec 071 §3). The same input gives the same token, so parallel calls get one successor
 * and the server can recognise it without storing it.
 */
export const generateReplacementRefreshToken = (input: {
  userId: string;
  sessionId: string;
  tokenId: string;
  issuedAt: Date;
  expiresAt: Date;
}): string =>
  jwt.sign(
    {
      userId: input.userId,
      sid: input.sessionId,
      jti: input.tokenId,
      iat: Math.floor(input.issuedAt.getTime() / 1000),
      exp: Math.floor(input.expiresAt.getTime() / 1000),
    },
    JWT_REFRESH_SECRET,
  );

/** The login a refresh token belongs to; null when we did not sign it, it ran out, or it is older than spec 071. */
export const readRefreshTokenSession = (token: string): string | null => {
  try {
    return (jwt.verify(token, JWT_REFRESH_SECRET) as Partial<TokenPayload>).sid ?? null;
  } catch {
    return null;
  }
};

/**
 * Generate both access and refresh tokens
 */
export const generateTokenPair = (
  user: AuthUser,
  refreshLifetimeMs?: number,
): { accessToken: string; refreshToken: string } => {
  return {
    accessToken: generateAccessToken(user),
    refreshToken: generateRefreshToken(user, refreshLifetimeMs),
  };
};
