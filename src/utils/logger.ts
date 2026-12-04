import winston from "winston";
import path from "path";
import fs from "fs";

const logLevel = process.env.LOG_LEVEL || "info";
const logFilePath = process.env.LOG_FILE_PATH || "./logs";

// Ensure logs directory exists
if (!fs.existsSync(logFilePath)) {
  fs.mkdirSync(logFilePath, { recursive: true });
}

// Custom log levels including HTTP
const customLevels = {
  levels: {
    error: 0,
    warn: 1,
    info: 2,
    http: 3,
    debug: 4,
  },
  colors: {
    error: "red",
    warn: "yellow",
    info: "green",
    http: "magenta",
    debug: "blue",
  },
};

// Add custom colors to winston
winston.addColors(customLevels.colors);

/**
 * Custom timestamp formatter for Pakistan Standard Time (PKT = UTC+5)
 */
const pktTimestamp = winston.format((info) => {
  const date = new Date();
  // Convert to PKT (UTC+5)
  const pktDate = new Date(date.getTime() + 5 * 60 * 60 * 1000);

  const year = pktDate.getUTCFullYear();
  const month = String(pktDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(pktDate.getUTCDate()).padStart(2, "0");
  const hours = String(pktDate.getUTCHours()).padStart(2, "0");
  const minutes = String(pktDate.getUTCMinutes()).padStart(2, "0");
  const seconds = String(pktDate.getUTCSeconds()).padStart(2, "0");
  const milliseconds = String(pktDate.getUTCMilliseconds()).padStart(3, "0");

  info.timestamp = `${year}-${month}-${day} ${hours}:${minutes}:${seconds}.${milliseconds} PKT`;
  return info;
});

/**
 * ── Secret redaction ───────────────────────────────────────────────────
 *
 * Logging a whole error object is convenient but dangerous: SDK errors carry
 * their request context, and Cloudinary's `request_options.headers.auth` holds
 * `"<api_key>:<api_secret>"`. Serialising that wrote the API secret in plaintext
 * into error.log / combined.log / warn.log / http.log (spec 023 cleanup job).
 *
 * This format scrubs every value before any transport serialises it, so a
 * careless `logger.error('...', { error })` can no longer leak credentials.
 * The key match is deliberately broad — over-redacting is the safe failure mode.
 */
const REDACTED = "[REDACTED]";

/**
 * Credential-shaped **and personal-data** key names.
 *
 * Keys are **normalised first** (non-alphanumerics stripped) because HTTP header
 * names are hyphenated. The previous pattern's `api_?key` alternative allowed
 * only an underscore, so `x-api-key` — exactly how axios stores request headers
 * in `error.config.headers` — matched nothing and the key was written to the log
 * files in plaintext, while the neighbouring `x-signature` was scrubbed. It
 * looked like a working scrub. Normalising makes `x-api-key`, `x_api_key`,
 * `X-Api-Key` and `apiKey` all match one rule.
 *
 * `email` and `phone` are here for a different reason: they are not secrets, they
 * are **personal data**. Customer names, emails and phone numbers travel through
 * this system by design (guest checkout, and the PaymentIntent payload requires
 * all three), so any container of that data passing through a log call must be
 * masked. Substring matching also covers `guestEmail`, `emailAddress`,
 * `phoneNumber` and `guestPhone` without extra entries.
 *
 * The match stays deliberately broad: over-redacting costs a debugger one
 * lookup, under-redacting persists a credential or a customer's contact details
 * to disk — and log files are the least-guarded artefact in most stacks.
 */
const SENSITIVE_KEY =
  /(auth|secret|password|passwd|token|cookie|credential|apikey|signature|databaseurl|directurl|dsn|email|phone)/i;

/** Normalise before testing — see the note on SENSITIVE_KEY. */
const isSensitiveKey = (key: string): boolean => SENSITIVE_KEY.test(key.replace(/[^a-z0-9]/gi, ""));

/**
 * Node's `req.rawHeaders` shape: `['x-api-key', '…', 'host', '…']` — a flat,
 * even-length array of strings, alternating name and value.
 *
 * The name half must also *look* like a header name (an RFC 7230 token). The check
 * started out as "even length, all non-empty strings", and that was wrong in a way
 * that cost real diagnosis: the ops alert for a rejected XPay webhook carries
 * `details: ['signature header present: false', '…a probe against a public endpoint']`,
 * which is an even-length pair of human sentences — so the *second* line, the one
 * explaining the cause, was treated as a header value next to a sensitive-looking
 * name and replaced with `[REDACTED]`. The email arrived unable to say why the
 * webhook had failed (spec 041 §13.1). Header names are always tokens; sentences
 * never are, so the narrowing keeps the protection and drops the false positive.
 */
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

const isAlternatingPairs = (value: unknown[]): boolean =>
  value.length >= 2 &&
  value.length % 2 === 0 &&
  value.every((item) => typeof item === "string" && item.length > 0) &&
  value.every((item, index) => index % 2 !== 0 || HEADER_NAME.test(item as string));

/** `{ name: string, value: … }` — the shape `Headers.entries()` produces. */
const isNameValuePair = (item: unknown): boolean =>
  !!item &&
  typeof item === "object" &&
  typeof (item as { name?: unknown }).name === "string" &&
  Object.prototype.hasOwnProperty.call(item, "value");

/**
 * Value shapes that are credentials **or personal data** even under an
 * innocuous key — or inside a bare message string, where there is no key at all.
 *
 * The email/phone entries exist because the key rule cannot reach
 * `` logger.warn(`Email to ${to} failed`) `` (the address is already part of the
 * message by the time we see it) or a bare `['x@y.com']` array element.
 */
const SECRET_PATTERNS: RegExp[] = [
  /\b\d{9,}:[A-Za-z0-9_-]{16,}\b/g, // provider key:secret (Cloudinary, S3, …)
  /\bBearer\s+[A-Za-z0-9._~+/-]{10,}=*/gi, // bearer tokens
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWTs
  /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?):\/\/[^\s"']+/gi, // connection strings
  // XPay secret API key (spec 041). The `sk` prefix is documented, and this
  // catches the shapes key-matching cannot see: a key interpolated into a bare
  // message string, or logged as an array element. Ids (`xpay_pi_…`) are left
  // alone — they are needed for debugging and are not credentials.
  /\bxpay_sk_[A-Za-z0-9_-]{4,}/gi,
  // Customer email addresses (personal data — spec 041 §7.7).
  /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
  // Phone numbers, matched in the two unambiguous directions only:
  //   · international form, which requires an explicit leading +
  //   · the local Pakistani mobile form, 03xx followed by 7 digits
  // Deliberately NOT a generic "long digit run": that would redact order
  // numbers, transaction ids and timestamps, destroying the diagnostics that
  // make payment failures debuggable.
  /\+\d[\d\s()-]{7,}\d/g,
  /\b03\d{2}[\s-]?\d{7}\b/g,
];

const redactString = (value: string): string => {
  let out = value;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
};

const redactValue = (value: unknown, depth = 0, seen = new WeakSet<object>()): unknown => {
  if (depth > 8) return "[Truncated]";
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;

  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    // Header-like arrays have no *keys* to match, so key-based redaction cannot
    // see them — and `req.rawHeaders` (a flat alternating name/value array) is
    // exactly that shape, i.e. the natural thing to log when debugging headers.
    // Verified leaking before this handling existed.
    if (isAlternatingPairs(value)) {
      return value.map((item, index) =>
        index % 2 === 1 &&
        typeof value[index - 1] === "string" &&
        isSensitiveKey(value[index - 1] as string)
          ? REDACTED
          : redactValue(item, depth + 1, seen),
      );
    }

    // `[{ name: 'x-api-key', value: '…' }]` — the shape `Headers.entries()` and
    // many SDK request dumps use.
    if (value.every(isNameValuePair)) {
      return value.map((item) => {
        const pair = item as { name: string; value: unknown };
        return isSensitiveKey(pair.name)
          ? { name: pair.name, value: REDACTED }
          : redactValue(item, depth + 1, seen);
      });
    }

    return value.map((item) => redactValue(item, depth + 1, seen));
  }

  // Errors: keep the diagnostic parts (name/message/stack + own extras such as
  // Cloudinary's `http_code`) while dropping the request context that leaks.
  if (value instanceof Error) {
    const extra = value as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = {
      name: value.name,
      message: redactString(value.message),
      stack: value.stack,
    };
    for (const [key, nested] of Object.entries(extra)) {
      if (key === "name" || key === "message" || key === "stack") continue;
      out[key] = isSensitiveKey(key) ? REDACTED : redactValue(nested, depth + 1, seen);
    }
    return out;
  }

  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redactValue(nested, depth + 1, seen);
  }
  return out;
};

/** Winston format — defence in depth; call-boundary redaction is the guarantee */
const redactSecrets = winston.format((info) => {
  try {
    const record = info as unknown as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key === "level") continue; // colorize() already decorated this one
      record[key] = redactValue(record[key]);
    }
  } catch {
    // Redaction must never break logging
  }
  return info;
});

// Define log format for files (JSON)
const fileFormat = winston.format.combine(
  redactSecrets(),
  pktTimestamp(),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json(),
);

// Console format for development (pretty-printed)
const consoleFormat = winston.format.combine(
  redactSecrets(),
  winston.format.colorize({ all: true }),
  pktTimestamp(),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const metaString = Object.keys(meta).length ? JSON.stringify(meta, null, 2) : "";
    return `${String(timestamp)} [${level}]: ${String(message)} ${metaString}`;
  }),
);

// Production console format (optimized for Hugging Face Space logs readability)
const productionConsoleFormat = winston.format.combine(
  redactSecrets(),
  pktTimestamp(),
  winston.format.errors({ stack: true }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const levelLabel = `[${level.toUpperCase()}]`.padEnd(7);

    // Format metadata for better readability
    let metaString = "";
    if (Object.keys(meta).length > 0) {
      // Special handling for common metadata structures
      const {
        service: _service,
        environment: _environment,
        version: _version,
        error,
        ...otherMeta
      } = meta;

      if (error && typeof error === "object") {
        const err = error as { name?: string; message?: string; stack?: string };
        // Format error details on separate lines
        metaString += `\n  ❌ Error: ${err.name || "Error"}: ${err.message || "Unknown error"}`;
        if (err.stack) {
          // Indent stack trace for readability
          const stackLines = err.stack.split("\n");
          const indentedStack = stackLines.map((line) => `    ${line}`).join("\n");
          metaString += `\n  Stack:\n${indentedStack}`;
        }
      }

      if (Object.keys(otherMeta).length > 0) {
        // Format other metadata as key-value pairs
        metaString += "\n  📋 Details:";
        Object.entries(otherMeta).forEach(([key, value]: [string, unknown]) => {
          const formattedValue: unknown =
            typeof value === "object"
              ? JSON.stringify(value, null, 2)
                  .split("\n")
                  .map((line, i) => (i === 0 ? line : `      ${line}`))
                  .join("\n")
              : value;
          metaString += `\n    • ${key}: ${String(formattedValue)}`;
        });
      }
    }

    // Add visual separator for errors and warnings
    const separator = level === "error" || level === "warn" ? "\n" + "─".repeat(80) : "";

    return `${separator}\n⏰ ${String(timestamp)} ${levelLabel} ${String(message)}${metaString}\n`;
  }),
);

// Create logger instance
const logger = winston.createLogger({
  levels: customLevels.levels,
  level: logLevel,
  format: fileFormat,
  defaultMeta: {
    service: "ibd-backend",
    environment: process.env.NODE_ENV || "development",
    version: process.env.npm_package_version || "1.0.0",
  },
  // Each file transport renders through the shared format so every log file has
  // an identical pipeline. (Redaction is NOT relied on here: it happens at the
  // call boundary — see below — because a payload already rendered into
  // `info[Symbol.for('message')]` is written verbatim by whichever transport
  // serialises it, bypassing later format passes.)
  transports: [
    // Error logs
    new winston.transports.File({
      format: fileFormat,
      filename: path.join(logFilePath, "error.log"),
      level: "error",
      maxsize: 5242880, // 5MB
      maxFiles: 5,
      tailable: true,
    }),
    // Warning logs
    new winston.transports.File({
      format: fileFormat,
      filename: path.join(logFilePath, "warn.log"),
      level: "warn",
      maxsize: 5242880, // 5MB
      maxFiles: 3,
      tailable: true,
    }),
    // HTTP access logs
    new winston.transports.File({
      format: fileFormat,
      filename: path.join(logFilePath, "http.log"),
      level: "http",
      maxsize: 10485760, // 10MB
      maxFiles: 7,
      tailable: true,
    }),
    // Combined logs (all levels)
    new winston.transports.File({
      format: fileFormat,
      filename: path.join(logFilePath, "combined.log"),
      maxsize: 10485760, // 10MB
      maxFiles: 5,
      tailable: true,
    }),
  ],
  // Handle exceptions and rejections
  exceptionHandlers: [
    new winston.transports.File({
      format: fileFormat,
      filename: path.join(logFilePath, "exceptions.log"),
      maxsize: 5242880, // 5MB
      maxFiles: 3,
    }),
  ],
  rejectionHandlers: [
    new winston.transports.File({
      format: fileFormat,
      filename: path.join(logFilePath, "rejections.log"),
      maxsize: 5242880, // 5MB
      maxFiles: 3,
    }),
  ],
});

// Console logging based on environment
if (process.env.NODE_ENV === "production") {
  // Production: structured console logs
  logger.add(
    new winston.transports.Console({
      format: productionConsoleFormat,
      level: "info", // Only info and above in production console
    }),
  );
} else {
  // Development: pretty console logs with colors
  logger.add(
    new winston.transports.Console({
      format: consoleFormat,
      level: "debug", // Show all logs in development
    }),
  );
}

/**
 * ── Call-boundary redaction ────────────────────────────────────────────
 *
 * The `redactSecrets()` format alone is NOT sufficient: winston applies a
 * transport's format in its own pass, and a payload already rendered into
 * `info[Symbol.for('message')]` by an earlier pass gets written verbatim — so a
 * raw Cloudinary error could still reach the log files (verified by test:
 * `auth: "<key>:<secret>"` landed in error.log while the console looked clean).
 *
 * Scrubbing the arguments here, before winston builds `info`, makes the
 * guarantee independent of format ordering and transport configuration.
 */
const redactArg = (value: unknown): unknown =>
  typeof value === "string" ? redactString(value) : redactValue(value);

const LEVEL_NAMES = Object.keys(customLevels.levels) as Array<keyof typeof customLevels.levels>;

/** A logger method with its arguments left open: everything passed through here is redacted first. */
type LogCall = (...args: unknown[]) => winston.Logger;

for (const level of LEVEL_NAMES) {
  const original = logger[level].bind(logger) as LogCall;
  Object.assign(logger, {
    [level]: (message: unknown, ...meta: unknown[]) =>
      original(redactArg(message), ...meta.map(redactArg)),
  });
}

// `logger.log(level, …)` bypasses the level helpers, so wrap it too.
//
// The single-object form (`logger.log(info)`) must stay **one** argument. That form is not
// exotic: it is what winston's own `RejectionHandler`/`ExceptionHandler` use
// (`this.logger.log(info)`), so rewriting it into `(info, undefined)` made winston take the
// `log(level, msg)` branch with the *info object* as the level name — and every unhandled
// rejection was then printed as
//
//     [winston] Unknown logger level: { error: [PrismaClientKnownRequestError], … }
//
// instead of as a rejection, while the real record lost its level for transport filtering.
// A rejection is precisely the log line an outage has to be diagnosed from (2026-09-29), so
// this preserves the caller's arity rather than normalising it away.
const originalLog = logger.log.bind(logger) as LogCall;
Object.assign(logger, {
  log: (level: unknown, message?: unknown, ...meta: unknown[]) => {
    if (message === undefined && level !== null && typeof level === "object") {
      return originalLog(redactValue(level));
    }
    return originalLog(level, redactArg(message), ...meta.map(redactArg));
  },
});

// Create convenience methods for common patterns
logger.logRequest = (method: string, path: string, meta?: Record<string, unknown>) => {
  logger.http(`${method} ${path}`, meta);
};

logger.logPerformance = (operation: string, duration: number, meta?: Record<string, unknown>) => {
  logger.info(`Performance: ${operation}`, { duration: `${duration}ms`, ...meta });
};

logger.logError = (error: Error, meta?: Record<string, unknown>) => {
  logger.error(error.message, {
    error: {
      name: error.name,
      message: error.message,
      stack: error.stack,
    },
    ...meta,
  });
};

// Extend logger type
declare module "winston" {
  interface Logger {
    logRequest: (method: string, path: string, meta?: Record<string, unknown>) => void;
    logPerformance: (operation: string, duration: number, meta?: Record<string, unknown>) => void;
    logError: (error: Error, meta?: Record<string, unknown>) => void;
  }
}

export default logger;
