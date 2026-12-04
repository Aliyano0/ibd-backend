/**
 * HTTP request metrics — RED (Rate, Errors, Duration) — spec 043 §5.
 *
 * **The gap this closes.**  There is no request counter and no latency histogram anywhere in the
 * API, so these three states are indistinguishable from outside:
 *
 *   1. the API is slow (checkout feels broken);
 *   2. the API is returning 500s (checkout is broken);
 *   3. the API is fine and XPay is slow (not our fault, but our page).
 *
 * Every other metric in this service describes the *payment path* or the *process*. None of them
 * can say whether a customer could check out.
 *
 * ── Cardinality, which is the whole design constraint here (043 §7) ──────────────────────────
 *
 * The API has **146 routes**. Labelling each one individually is 146 x 4 methods x 4 status
 * classes = 2,336 counter series, ~5,200 with histogram buckets, for mostly-admin endpoints that
 * will never be interesting. So routes are collapsed into **10 named groups**.
 *
 * **`route="other"` is the important one.** Without it a newly added endpoint would be silently
 * unmonitored and nobody would know. With it, growth in `other` is the signal that a route has
 * become worth promoting — the mechanism has to allow growth without rewriting this file.
 *
 * **Never label with a request value.** No userId, orderId, productId, session or raw path. The
 * route *template* (`/orders/:id`) is one series; the raw URL (`/orders/8f3a-9c2`) is one series
 * *per order*, forever, for data no alert needs. That is the failure mode 043 §7 exists to
 * prevent, and `routeGroup()` below is the only place a route string enters a label.
 *
 * **Cost: ~620 series** (10 groups x 4 methods x 4 statuses = 160 counters, 10 x 9 buckets x 4 =
 * 360 histogram buckets, ~40 in-flight gauges). Total budget with Tiers 1-4: ~830 of 10,000.
 */

import type { NextFunction, Request, Response } from "express";
import { Counter, Gauge, Histogram } from "@prometheus-io/client";
import { metricsRegistry } from "@utils/metrics.js";

/**
 * The allowlist (043 §8). Order matters: the first matching prefix wins, so the specific
 * money-path groups are listed before the broader ones they overlap.
 */
const ROUTE_GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["webhook", ["/api/v1/webhooks"]],
  ["checkout", ["/api/v1/orders", "/api/v1/payment", "/api/v1/payments"]],
  ["cart", ["/api/v1/cart"]],
  ["auth", ["/api/v1/auth"]],
  ["admin", ["/api/v1/admin"]],
  ["catalog", ["/api/v1/products", "/api/v1/categories", "/api/v1/shipping-methods"]],
  ["review", ["/api/v1/reviews"]],
  ["promo", ["/api/v1/promo-codes"]],
  ["user", ["/api/v1/users"]],
  ["health", ["/api/v1/health"]],
] as const;

/** Collapses an Express route template to its group. Unmatched routes become `other`. */
export const routeGroup = (path: string | undefined): string => {
  if (!path) return "other";
  for (const [group, prefixes] of ROUTE_GROUPS) {
    if (prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
      return group;
    }
  }
  return "other";
};

/**
 * 2xx/3xx/4xx/5xx rather than the raw status.
 *
 * A raw `status` label is a textbook mistake: it is *almost* bounded (there are ~60 codes) but it
 * multiplies every other label by that many, and the four classes are what the rules and the
 * dashboard actually ask about.
 */
const statusClass = (status: number): string => {
  if (status >= 500) return "5xx";
  if (status >= 400) return "4xx";
  if (status >= 300) return "3xx";
  return "2xx";
};

const requests = new Counter({
  name: "ibd_http_requests_total",
  help: "HTTP requests by method, route group and status class",
  labelNames: ["method", "route", "status_class"],
  registers: [metricsRegistry],
});

const duration = new Histogram({
  name: "ibd_http_request_duration_seconds",
  help: "HTTP request duration by method and route group",
  labelNames: ["method", "route"],
  // Upper bound matches the 30 s client/timeout budget; the 0.05/0.25/1/2/5 split puts a
  // resolution point either side of the p95 > 2 s threshold in the rules.
  buckets: [0.05, 0.25, 0.5, 1, 2, 5, 10, 20, 30],
  registers: [metricsRegistry],
});

const inFlight = new Gauge({
  name: "ibd_http_requests_in_flight",
  help: "HTTP requests currently being served, by method and route group",
  labelNames: ["method", "route"],
  registers: [metricsRegistry],
});

/**
 * Full route template for a finished request: the router mount (`baseUrl`, e.g. `/api/v1`) plus
 * the matched template (`req.route.path`, e.g. `/orders/:id`). `req.route.path` alone is relative
 * to the mount, so it never matched the `/api/v1/...` prefixes and every request was `other`.
 * A request that matched no route (404) has no template and is `other` by design — the raw path
 * is never used, because it would let any scanner mint label values.
 */
const resolveRoute = (req: Request): string => {
  const template = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof template !== "string") return "other";
  return routeGroup(`${req.baseUrl ?? ""}${template}`);
};

/**
 * Express middleware. Mount it **after** `app.set('trust proxy', 1)` so the client IP is correct
 * behind HF's proxy, and register the timer on `res` via `finish`/`close` so a client that
 * disconnects mid-request is still counted — an aborted request that never increments would make
 * the rate systematically under-count, and the 5xx *ratio* rule would be skewed by exactly the
 * requests most likely to have failed.
 */
export const httpMetrics = (req: Request, res: Response, next: NextFunction): void => {
  // `req.route` is undefined in middleware (the router sets it further down), so the route
  // template is only available once the request has matched — which is why the labels are
  // resolved in the finish handler.
  const method = req.method;
  const startedAt = process.hrtime.bigint();
  let settled = false;

  // The in-flight gauge is incremented on the *unresolved* path (the only thing available now)
  // and MUST be decremented on that same value. Resolving the group again at finish time would
  // decrement a different label set for any grouped route, and the gauge would drift steadily
  // negative — a leak that looks like a slow leak of concurrent requests.
  const inFlightRoute = routeGroup(req.path);
  inFlight.inc({ method, route: inFlightRoute });

  const settle = (): void => {
    if (settled) return;
    settled = true;
    const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
    const route = resolveRoute(req);
    requests.inc({ method, route, status_class: statusClass(res.statusCode) });
    duration.observe({ method, route }, seconds);
    inFlight.dec({ method, route: inFlightRoute });
  };

  res.once("finish", settle);
  res.once("close", settle);

  next();
};

export const httpMetricHandles = { requests, duration, inFlight, statusClass, ROUTE_GROUPS };
