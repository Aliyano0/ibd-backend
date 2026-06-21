// Extend Express Request type to include user information
import { Request } from 'express';
import { UserRole } from './common.types.js';

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
