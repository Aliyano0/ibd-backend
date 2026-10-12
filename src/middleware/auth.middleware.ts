import type { Request, Response, NextFunction } from 'express';
import { UnauthorizedError, ForbiddenError } from '@utils/errors.js';
import { verifyAccessToken } from '@config/jwt.js';
import type { UserRole } from '@/src/types/common.types.js';
import { STAFF_ROLES } from '@utils/constants.js';

/**
 * Authentication middleware
 * Verifies JWT token and attaches user to request
 */

export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('No token provided');
    }

    const token = authHeader.substring(7);

    // Verify JWT token
    const user = verifyAccessToken(token);
    req.user = user;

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
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new ForbiddenError('Insufficient permissions'));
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

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next();
      return;
    }

    const token = authHeader.substring(7);

    // Try to verify JWT token
    try {
      const user = verifyAccessToken(token);
      req.user = user;
    } catch (_error) {
      // Silently fail for optional auth
    }

    next();
  } catch (_error) {
    // Silently fail for optional auth
    next();
  }
};

/**
 * Staff authorization middleware (spec 048)
 * Requires an authenticated ADMIN or MODERATOR. Use it only on routes a moderator is meant to reach
 * (dashboard, orders, payment verification); everything else stays on `requireAdmin`.
 */
export const requireStaff = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user) {
    next(new UnauthorizedError('Authentication required'));
    return;
  }

  if (!STAFF_ROLES.includes(req.user.role)) {
    next(new ForbiddenError('Staff access required'));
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
    next(new UnauthorizedError('Authentication required'));
    return;
  }

  if (req.user.role !== 'ADMIN') {
    next(new ForbiddenError('Admin access required'));
    return;
  }

  next();
};
