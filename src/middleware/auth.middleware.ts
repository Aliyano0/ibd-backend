import type { Request, Response, NextFunction } from "express";
import { ApiError, UnauthorizedError, ForbiddenError } from "@utils/errors.js";
import { verifyAccessToken } from "@config/jwt.js";
import { prisma } from "@config/database.js";
import type { UserRole } from "@/src/types/common.types.js";
import type { AuthUser } from "@/src/types/express.js";
import { ERROR_CODES, STAFF_ROLES } from "@utils/constants.js";
import {
  dropCachedAuthUser,
  getCachedAuthUser,
  getCachedSessionLive,
  setCachedAuthUser,
  setCachedSessionLive,
  type CachedAuthUser,
} from "@utils/auth-user-cache.js";

const readUserRow = async (userId: string): Promise<CachedAuthUser | null> => {
  const cached = getCachedAuthUser(userId);
  if (cached) return cached;

  const found = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      role: true,
      tokenVersion: true,
      isActive: true,
    },
  });
  if (!found) return null;

  const row = {
    id: found.id,
    email: found.email,
    role: found.role,
    tokenVersion: found.tokenVersion,
    isActive: found.isActive,
  };
  setCachedAuthUser(userId, row);
  return row;
};

/**
 * Spec 071: the login behind the token still exists; logging out deletes it. A token without a session id was made
 * before that spec and lives at most 15 minutes, so it is let through: the release signs nobody out.
 */
const isSessionLive = async (sessionId: string | undefined): Promise<boolean> => {
  if (!sessionId) return true;
  const cached = getCachedSessionLive(sessionId);
  if (cached !== undefined) return cached;

  const found = await prisma.session.findUnique({
    where: { id: sessionId },
    select: { id: true },
  });
  setCachedSessionLive(sessionId, found !== null);
  // Read back: a logout that finished while this query ran has the last word
  return getCachedSessionLive(sessionId) ?? found !== null;
};

/**
 * Spec 053 §3: a valid JWT is not sufficient. The user row must still exist,
 * be active and carry the same tokenVersion, and the login must not have been
 * logged out (spec 071). The role is taken from the row so a role change or
 * deactivation ends an old access token before it expires.
 */
const resolveAuthUser = async (token: string): Promise<AuthUser> => {
  const claims = verifyAccessToken(token);
  const [row, sessionLive] = await Promise.all([
    readUserRow(claims.id),
    isSessionLive(claims.sessionId),
  ]);

  if (!row || !sessionLive) {
    throw new UnauthorizedError("Session is no longer valid", ERROR_CODES.TOKEN_REVOKED);
  }

  if (!row.isActive || claims.tokenVersion !== row.tokenVersion) {
    dropCachedAuthUser(claims.id);
    throw new UnauthorizedError("Session is no longer valid", ERROR_CODES.TOKEN_REVOKED);
  }

  return {
    id: row.id,
    email: row.email,
    role: row.role,
    tokenVersion: row.tokenVersion,
  };
};

/**
 * Authentication middleware
 * Verifies JWT token and attaches the current user row to the request
 */

export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("No token provided");
    }

    req.user = await resolveAuthUser(authHeader.substring(7));

    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Authorization middleware factory
 * Checks if authenticated user has required role
 */
export const authorize = (...allowedRoles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError("Authentication required"));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new ForbiddenError("Insufficient permissions"));
      return;
    }

    next();
  };
};

/**
 * Optional authentication middleware
 * Attaches user if token is valid, but doesn't fail if missing
 */
export const optionalAuthenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      next();
      return;
    }

    try {
      req.user = await resolveAuthUser(authHeader.substring(7));
    } catch (error) {
      // Spec 053 §3: an expired or malformed token still means "guest", as before.
      // A *revoked* login must not silently turn a signed-in order into a guest order.
      if (error instanceof ApiError && error.code === ERROR_CODES.TOKEN_REVOKED) {
        next(error);
        return;
      }
    }

    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Staff authorization middleware (spec 048)
 * Requires an authenticated ADMIN or MODERATOR. Use it only on routes a moderator is meant to reach
 * (dashboard, orders, payment verification); everything else stays on `requireAdmin`.
 */
export const requireStaff = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user) {
    next(new UnauthorizedError("Authentication required"));
    return;
  }

  if (!STAFF_ROLES.includes(req.user.role)) {
    next(new ForbiddenError("Staff access required"));
    return;
  }

  next();
};

/**
 * Admin authorization middleware
 * Requires user to be authenticated and have ADMIN role
 */
export const requireAdmin = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user) {
    next(new UnauthorizedError("Authentication required"));
    return;
  }

  if (req.user.role !== "ADMIN") {
    next(new ForbiddenError("Admin access required"));
    return;
  }

  next();
};
