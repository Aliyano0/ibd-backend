import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getInternalApiConfig, type InternalApiConfig } from "@config/internal-api.js";
import { ERROR_CODES } from "@utils/constants.js";
import { ApiError } from "@utils/errors.js";
import {
  CALLER_HEADER,
  CLIENT_IP_HEADER,
  CLIENT_UA_HEADER,
  MAX_USER_AGENT_LENGTH,
  REQUEST_ID_HEADER,
  SERVICE_CALLER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  VISITOR_CALLER,
  hashIp,
  isPublicIp,
  normalizeIp,
  verifySignature,
  verifyStaticSignature,
} from "@utils/internal-signing.js";
import logger from "@utils/logger.js";

/**
 * Paths, relative to the API prefix, that are never signature-checked:
 *  - /health            hosting probes and uptime monitors;
 *  - /webhooks/         providers call these; each route verifies its own provider signature (XPay, Brevo);
 *  - /auth/google/      the browser is redirected here by the sign-in page, so it cannot carry a server-made signature.
 * Anything else under the prefix needs a signature when the mode is `enforce`.
 */
export const UNSIGNED_PREFIXES = ["/health", "/webhooks/", "/auth/google/"] as const;

/**
 * Public read routes the storefront may call as `service:web` with a static (untimed) signature: its cached
 * catalogue reads, which have no visitor. GET only, and only these. Staff-only routes under the same prefixes still
 * need a bearer token, which a service call is not allowed to carry. The storefront keeps the same list
 * (ibd-frontend/lib/internal-signing.ts).
 */
export const SERVICE_GET_PREFIXES = [
  "/products",
  "/categories",
  "/brands",
  "/shipping-methods",
  "/store-settings",
  "/variants",
  "/payments/xpay/config",
  "/campaigns",
  "/kits",
] as const;

/** Under an allowed prefix but never for a service call. */
const SERVICE_DENIED_PREFIXES = ["/shipping-methods/admin"] as const;

/**
 * The only writes a timestamped service call may make. A token refresh can run in the storefront's proxy, where there
 * is no request to read the visitor from; it is authorised by the refresh token in its body.
 */
export const SERVICE_TIMESTAMPED_POSTS = ["/auth/refresh"] as const;

export type SignatureFailure =
  | "missing_signature"
  | "bad_signature"
  | "stale"
  | "bad_caller"
  | "invalid_client_ip"
  | "non_public_client_ip"
  | "service_not_allowed";

export interface InternalSignatureOptions {
  /** The API prefix, e.g. `/api/v1`. */
  apiPrefix: string;
  config?: InternalApiConfig;
  /** Seconds since the epoch; replaceable in tests. */
  nowSec?: () => number;
}

/** Matches a path against prefixes on whole segments: "/products" matches "/products/5" but not "/productsx". */
function matches(path: string, prefix: string): boolean {
  const bare = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  return path === bare || path.startsWith(`${bare}/`);
}

function truncate(value: string | undefined): string {
  return (value ?? "").slice(0, MAX_USER_AGENT_LENGTH);
}

/**
 * Checks the storefront's signature on every call under the API prefix (spec 051). See config/internal-api.ts for the
 * three modes. On success it records who is calling in `req.callerContext`, and for a visitor it replaces `req.ip` with
 * the signed visitor IP, so every limiter and log line that already reads `req.ip` becomes per-visitor.
 *
 * It must run after the JSON body parser (the signature covers the raw body bytes the parser retained) and before the
 * rate limiters (so they see the visitor's IP, not the storefront server's).
 */
export function internalSignature(options: InternalSignatureOptions): RequestHandler {
  const config = options.config ?? getInternalApiConfig();
  const prefix = options.apiPrefix.toLowerCase();
  const nowSec = options.nowSec ?? (() => Math.floor(Date.now() / 1000));

  if (config.mode === "off") return (_req, _res, next) => next();

  /** A cached catalogue read: `service:web` with no timestamp. See the signature shapes in utils/internal-signing. */
  function checkStaticRead(
    req: Request,
    relPath: string,
    signature: string,
  ): SignatureFailure | null {
    if (req.get(CLIENT_IP_HEADER) !== undefined || req.get(CLIENT_UA_HEADER) !== undefined) {
      return "bad_caller";
    }
    const valid = verifyStaticSignature(
      { signature, method: req.method, pathWithQuery: req.originalUrl, caller: SERVICE_CALLER },
      config.secrets,
    );
    if (!valid) return "bad_signature";

    const readOnly = req.method === "GET" || req.method === "HEAD";
    const allowed =
      SERVICE_GET_PREFIXES.some((p) => matches(relPath, p)) &&
      !SERVICE_DENIED_PREFIXES.some((p) => matches(relPath, p));
    // A service call never acts for a signed-in user, and the signature does not cover a body: refuse both.
    if (!readOnly || !allowed || req.get("authorization") !== undefined || req.rawBody?.length) {
      return "service_not_allowed";
    }
    req.callerContext = { kind: "service", requestId: "" };
    return null;
  }

  /** Returns why the call is refused, or null after attaching the caller context. */
  function check(req: Request, relPath: string): SignatureFailure | null {
    const signature = req.get(SIGNATURE_HEADER);
    if (signature === undefined) return "missing_signature";

    const caller = req.get(CALLER_HEADER) ?? "";
    const timestamp = req.get(TIMESTAMP_HEADER);
    if (caller === SERVICE_CALLER && timestamp === undefined) {
      return checkStaticRead(req, relPath, signature);
    }

    const clientIp = req.get(CLIENT_IP_HEADER);
    const userAgent = req.get(CLIENT_UA_HEADER);
    const requestId = req.get(REQUEST_ID_HEADER) ?? "";
    const verdict = verifySignature(
      {
        signature,
        timestamp: timestamp ?? "",
        method: req.method,
        pathWithQuery: req.originalUrl,
        caller,
        clientIp: clientIp ?? "",
        userAgent: truncate(userAgent),
        requestId,
        body: req.rawBody ?? "",
      },
      config.secrets,
      nowSec(),
    );
    if (verdict !== "ok") return verdict;

    if (caller === SERVICE_CALLER) {
      if (clientIp !== undefined || userAgent !== undefined) return "bad_caller";
      if (req.method !== "POST" || !SERVICE_TIMESTAMPED_POSTS.some((p) => matches(relPath, p))) {
        return "service_not_allowed";
      }
      req.callerContext = { kind: "service", requestId };
      return null;
    }

    if (caller !== VISITOR_CALLER) return "bad_caller";
    const ip = normalizeIp(clientIp);
    if (ip === null) return "invalid_client_ip";
    // The real IP can be lost on the way (a proxy that hides it turns every visitor into 127.0.0.1); refuse that in
    // production rather than count every customer as one person.
    if (config.production && !isPublicIp(ip)) return "non_public_client_ip";

    req.callerContext = {
      kind: "visitor",
      ip,
      ipHash: hashIp(ip, config.ipHashSecret),
      userAgent: truncate(userAgent),
      requestId,
    };
    // Every limiter and log line reads req.ip; from here it is the visitor's, not the storefront server's.
    Object.defineProperty(req, "ip", { value: ip, configurable: true, enumerable: true });
    return null;
  }

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.method === "OPTIONS") {
      next();
      return;
    }

    // Lower case: Express routes without regard to case, so the check must not be fooled by `/API/V1/Admin`.
    const path = req.originalUrl.split("?")[0]!.toLowerCase();
    if (path !== prefix && !path.startsWith(`${prefix}/`)) {
      next();
      return;
    }
    const relPath = path.slice(prefix.length) || "/";
    if (UNSIGNED_PREFIXES.some((p) => matches(relPath, p))) {
      next();
      return;
    }

    const failure = check(req, relPath);
    if (failure === null) {
      next();
      return;
    }

    const requestId = (req as Request & { id?: string }).id;
    logger.warn("[Security] internal signature check failed", {
      reason: failure,
      mode: config.mode,
      method: req.method,
      path,
      requestId,
      ipHash: hashIp(req.ip ?? "unknown", config.ipHashSecret),
    });

    if (config.mode === "enforce") {
      next(
        new ApiError(
          403,
          ERROR_CODES.INVALID_INTERNAL_SIGNATURE,
          "Invalid or missing request signature",
        ),
      );
      return;
    }
    // log mode: the call goes through, treated as an unsigned caller.
    req.callerContext = { kind: "unsigned" };
    next();
  };
}
