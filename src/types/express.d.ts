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
      /**
       * Raw request bytes, retained by the JSON parser's `verify` hook
       * (Spec 041 §7.1 / H1).
       *
       * Needed to verify webhook HMAC signatures against exactly what arrived,
       * rather than against a re-serialization of the parsed object — the two
       * differ whenever key order, spacing, unicode escaping or number
       * formatting differ. Optional: it is only populated for requests that
       * went through `express.json()`, and it is a reference to the buffer the
       * parser already allocated, so retaining it costs nothing.
       */
      rawBody?: Buffer;
    }
  }
}
