// Extend Express Request type to include user information
import { UserRole } from "./common.types.js";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  /** Spec 053 §3: compared with the user row's tokenVersion on every request. An absent value means 0. */
  tokenVersion?: number;
  /** Spec 071: the login (`sessions` row) the token belongs to. Absent in tokens made before that spec. */
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** Request ID, set by the logging middleware. */
      id?: string;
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
      /**
       * Who is calling, set by the internal-signature middleware (spec 051). `visitor`: the storefront acting for a
       * person, with their signed IP (which also replaces `req.ip`). `service`: the storefront itself, no visitor.
       * `unsigned`: no valid signature (webhooks, health, OAuth redirects, or any call in `log` mode that failed).
       * Absent when request signing is off.
       */
      callerContext?:
        | { kind: "visitor"; ip: string; ipHash: string; userAgent: string; requestId: string }
        | { kind: "service"; requestId: string }
        | { kind: "unsigned" };
    }
  }
}
