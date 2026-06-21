import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError } from '@utils/errors.js';
import type { UserRole } from '@prisma/client';

/**
 * Middleware to check if user has required role
 */
export const requireRole = (...roles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    // User should be attached by authenticate middleware
    if (!req.user) {
      throw new ForbiddenError('Authentication required');
    }

    // Check if user has one of the required roles
    if (!roles.includes(req.user.role as UserRole)) {
      throw new ForbiddenError('Insufficient permissions');
    }

    next();
  };
};
