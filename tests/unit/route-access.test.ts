/**
 * Who can reach which route (spec 051 §7).
 *
 * `ACCESS` below is the reviewed list of every route in the API. The tests fail when
 *  - a route exists that is not listed, or a listed route is gone: a new route cannot ship without someone deciding
 *    who may call it;
 *  - a caller gets further than the list allows, or is stopped where it should get through;
 *  - a request is answered by a different route than the one addressed (an earlier `/:id` swallowing `/bulk-update`).
 *
 * No database and no side effects: each route's LAST handler is replaced by a stand-in, so only the real middleware
 * runs. So this proves the route-level guards, not what a handler checks itself. Ownership ("is this MY order?"), draft
 * and tracking tokens and webhook signatures are tested next to the code that does them.
 */
import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import express, { type Express, type RequestHandler } from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { installNoDbAuthStub } from "../helpers/no-db-auth-stub.js";

// Spec 053 §3: the route guards now read a user row. This suite never uses the
// database, so install the minimal stub before importing the app (ESM links
// static imports before the module body runs, which is too late to mock).
installNoDbAuthStub();
const { createApp } = await import("../../src/app.ts");
const { generateAccessToken } = await import("../../src/config/jwt.ts");

type Level =
  /** Anyone. */
  | "public"
  /** Anyone, but a request without a sign-in token needs a CSRF token. */
  | "guest-csrf"
  /** Any signed-in account. */
  | "signed-in"
  /** MODERATOR or ADMIN (spec 048). */
  | "staff"
  | "admin"
  /** The handler checks its own secret (metrics token, webhook token), so it is left in place. */
  | "own-secret";

const routes = (level: Level, ...keys: string[]) =>
  keys.map((key): [string, Level] => [key.replace(" /", " /api/v1/"), level]);

const ACCESS = new Map<string, Level>([
  // Outside the API prefix: Prometheus metrics, guarded by METRICS_TOKEN.
  ["GET /metrics", "own-secret"],
  ["POST /metrics/synthetic", "own-secret"],

  ...routes("own-secret", "POST /webhooks/brevo"),
  ...routes(
    "public",
    // health, CSRF, webhooks (the XPay handler verifies the signature itself)
    "GET /health",
    "GET /health/db",
    "GET /csrf-token",
    "GET /webhooks/brevo/health",
    "POST /webhooks/xpay",
    // sign-in and account recovery
    "GET /auth/google/login",
    "GET /auth/google/callback",
    "POST /auth/oauth/exchange", // spec 065: the one-time code of a Google sign-in, signed storefront call
    "POST /auth/register",
    "POST /auth/verify-email",
    "POST /auth/resend-verification",
    "POST /auth/login",
    "POST /auth/refresh",
    "POST /auth/request-password-reset",
    "POST /auth/forgot-password",
    "POST /auth/reset-password",
    "POST /auth/logout",
    // catalogue (an admin token only adds hidden items)
    "GET /categories",
    "GET /categories/tree-view",
    "GET /categories/slug/:slug",
    "GET /categories/slug/:slug/products",
    "GET /categories/:id",
    "GET /categories/:id/products",
    "GET /brands",
    "GET /campaigns",
    "GET /campaigns/slugs",
    "GET /campaigns/slug/:slug",
    "GET /campaigns/slug/:slug/products",
    "GET /sales",
    "GET /spend-deals",
    "GET /kits",
    "GET /kits/slug/:slug",
    "GET /products",
    "GET /products/featured",
    "GET /products/new-arrivals",
    "GET /products/locally-manufactured",
    "GET /products/:id",
    "GET /products/:id/stock",
    "GET /products/slug/:slug",
    "GET /products/:productId/variants",
    "GET /variants/:variantId/images",
    "GET /products/:productId/images",
    "GET /products/:productId/specifications",
    "GET /products/:productId/reviews",
    "GET /shipping-methods",
    "GET /shipping-methods/:id",
    "GET /store-settings",
    // orders and payments a guest follows with an email, order number or token the handler checks
    "POST /orders/quote",
    "POST /orders/track",
    "GET /orders/draft/:token",
    "POST /orders/draft/send-link",
    "POST /orders/draft/:token/continue-as-guest",
    "GET /orders/:orderId/receipt/thumbnail",
    "GET /payment/bank-details",
    "GET /payments/xpay/config",
    "GET /payments/xpay/order/:orderId/status",
    "GET /payments/xpay/:paymentIntentId/status",
    "POST /promo-codes/validate",
  ),
  ...routes(
    "guest-csrf",
    "POST /orders",
    "POST /orders/draft",
    "POST /orders/:orderId/receipt",
    "POST /payment/receipts",
    "POST /payments/xpay/intent",
    "POST /inquiries",
    // Spec 056 §6 — public review-invite endpoints (token in the request body).
    "POST /review-invites/lookup",
    "POST /review-invites/reviews",
  ),
  ...routes(
    "signed-in",
    "GET /auth/me",
    "POST /auth/change-password",
    "POST /auth/logout-all",
    "DELETE /auth/account",
    "GET /users/profile",
    "PUT /users/profile",
    "PUT /users/password",
    "GET /users/me/draft",
    "POST /users/me/draft/resume",
    "DELETE /users/me/draft",
    "GET /users/addresses",
    "GET /users/addresses/:addressId",
    "POST /users/addresses",
    "PUT /users/addresses/:addressId",
    "DELETE /users/addresses/:addressId",
    "GET /users/me/wishlist",
    "POST /users/me/wishlist",
    "POST /users/me/wishlist/merge",
    "DELETE /users/me/wishlist/:productId",
    "GET /cart",
    "POST /cart/items",
    "PUT /cart/items/:cartItemId",
    "DELETE /cart/items/:cartItemId",
    "POST /cart/kits",
    "PUT /cart/kits/:cartKitId",
    "DELETE /cart/kits/:cartKitId",
    "DELETE /cart",
    "GET /cart/count",
    "GET /orders",
    "GET /orders/:orderId",
    "POST /orders/:orderId/cancel",
    "POST /reviews",
    "GET /reviews/my-reviews",
    "GET /reviews/:reviewId",
    "PUT /reviews/:reviewId",
    "DELETE /reviews/:reviewId",
  ),
  // What a moderator may do: dashboard, orders and payment checks. Nothing in the catalogue, settings or users.
  ...routes(
    "staff",
    "GET /admin/dashboard/stats",
    // Spec 072: review links for orders. The service keeps cancelling a quick link for admins.
    "GET /admin/orders/:orderId/review-link",
    "POST /admin/orders/:orderId/review-link",
    "DELETE /admin/review-links/:id",
    "GET /admin/dashboard/overview",
    "GET /admin/dashboard/orders",
    "GET /admin/products/low-stock",
    "GET /admin/reports",
    "GET /admin/orders",
    "POST /admin/orders",
    // Spec 057 §9 — the manual order screen's price quote.
    "POST /admin/orders/quote",
    "PUT /admin/orders/:orderId/status",
    // Spec 055 — courier tracking (staff list + shipment save).
    "GET /admin/orders/courier-names",
    "PUT /admin/orders/:orderId/shipment",
    "PATCH /admin/orders/:orderId/items/:itemId/wrapped",
    "PUT /admin/orders/:orderId/payment-status",
    "GET /admin/orders/pending-verification",
    "POST /admin/orders/:orderId/verify-payment",
    "GET /admin/orders/verification-history",
  ),
  ...routes(
    "admin",
    "PUT /categories/reorder",
    "POST /categories/bulk-create",
    "DELETE /categories/bulk-delete",
    "POST /categories",
    "PUT /categories/:id",
    "DELETE /categories/:id",
    "POST /products",
    "PUT /products/:id",
    "DELETE /products/:id",
    "POST /variants",
    "POST /variants/bulk-create",
    "PUT /variants/bulk-update",
    "DELETE /variants/bulk-delete",
    "PUT /variants/:id",
    "DELETE /variants/:id",
    "PATCH /products/:productId/default-variant",
    "POST /variant-images",
    "PUT /variant-images/:id",
    "DELETE /variant-images/:id",
    "POST /products/:id/images",
    "POST /images",
    "PUT /images/:id",
    "DELETE /images/:id",
    "POST /specifications",
    "PUT /specifications/:id",
    "DELETE /specifications/:id",
    "POST /inventory",
    "GET /products/:productId/inventory",
    "GET /admin/users",
    "PUT /admin/users/:id/role",
    "PUT /admin/users/:id/status",
    "POST /admin/products",
    "PUT /admin/products/:id",
    "DELETE /admin/products/:id",
    "POST /admin/products/:id/images",
    "DELETE /admin/products/:productId/images/:id",
    "POST /admin/variants/:variantId/images",
    "POST /admin/products/inventory",
    "GET /admin/products/:productId/inventory",
    "POST /admin/categories",
    "PUT /admin/categories/:id",
    "DELETE /admin/categories/:id",
    "GET /admin/brands",
    "POST /admin/brands",
    "PUT /admin/brands/reorder",
    "PUT /admin/brands/:id",
    "DELETE /admin/brands/:id",
    // Spec 057 — campaigns and timed sales (admin only).
    "GET /admin/campaigns",
    "POST /admin/campaigns",
    "POST /admin/campaigns/hero-image",
    "POST /admin/campaigns/:id/copy",
    "GET /admin/campaigns/:id",
    "PUT /admin/campaigns/:id",
    "PATCH /admin/campaigns/:id/switch",
    "DELETE /admin/campaigns/:id",
    "GET /admin/sales",
    "POST /admin/sales",
    "POST /admin/sales/preview",
    "GET /admin/sales/:id",
    "PUT /admin/sales/:id",
    "PATCH /admin/sales/:id/switch",
    "DELETE /admin/sales/:id",
    "POST /admin/sales/:id/copy",
    // Spec 057 — quantity deals and spend and save (admin only).
    "GET /admin/quantity-deals",
    "POST /admin/quantity-deals",
    "POST /admin/quantity-deals/preview",
    "GET /admin/quantity-deals/:id",
    "PUT /admin/quantity-deals/:id",
    "PATCH /admin/quantity-deals/:id/switch",
    "DELETE /admin/quantity-deals/:id",
    "POST /admin/quantity-deals/:id/copy",
    "GET /admin/spend-deals",
    "POST /admin/spend-deals",
    "POST /admin/spend-deals/preview",
    "GET /admin/spend-deals/:id",
    "PUT /admin/spend-deals/:id",
    "PATCH /admin/spend-deals/:id/switch",
    "DELETE /admin/spend-deals/:id",
    "POST /admin/spend-deals/:id/copy",
    // Spec 072: quick review links and the list of links (admin only).
    "GET /admin/review-links",
    "POST /admin/review-links",
    // Spec 057 — kits (admin only).
    "GET /admin/kits",
    "POST /admin/kits",
    "POST /admin/kits/preview",
    "POST /admin/kits/image",
    "GET /admin/kits/:id",
    "PUT /admin/kits/:id",
    "PATCH /admin/kits/:id/switch",
    "DELETE /admin/kits/:id",
    "POST /admin/kits/:id/copy",
    "GET /admin/features",
    "PATCH /admin/features/:id",
    "POST /shipping-methods/admin",
    "GET /shipping-methods/admin/all",
    "PUT /shipping-methods/admin/:id",
    "PUT /shipping-methods/admin/:id/rates",
    "DELETE /shipping-methods/admin/:id",
    "GET /admin/promo-codes",
    "GET /admin/promo-codes/:id/stats",
    "POST /admin/promo-codes",
    "PUT /admin/promo-codes/:id",
    "DELETE /admin/promo-codes/:id",
    "PUT /admin/reviews/:reviewId/approve",
    // Spec 056 — review moderation queue and status change (admin only).
    "GET /admin/reviews",
    "PUT /admin/reviews/:reviewId/status",
  ),
]);

/** Marks which route answered, so a request swallowed by another route shows up. */
const MATCHED = "x-test-matched-route";
const REACHED = 299;

interface Layer {
  handle: RequestHandler & { stack?: unknown[] };
  route?: { path: string; stack: { method: string; handle: RequestHandler }[] };
}

/** Builds the real app, records where each router is mounted, and instruments every route. */
const buildInstrumentedApp = (): { app: Express; found: string[] } => {
  const mounts: { prefix: string; stack: Layer[] }[] = [];
  const proto = express.application as unknown as { use: (...args: unknown[]) => unknown };
  const realUse = proto.use;
  proto.use = function (this: unknown, ...args: unknown[]) {
    const prefix = typeof args[0] === "string" ? args[0] : "";
    for (const arg of args) {
      const stack = (arg as { stack?: Layer[] } | undefined)?.stack;
      if (typeof arg === "function" && Array.isArray(stack)) mounts.push({ prefix, stack });
    }
    return realUse.apply(this, args);
  };

  let app: Express;
  try {
    app = createApp();
  } finally {
    proto.use = realUse;
  }
  // Routes declared straight on the app rather than on a router.
  mounts.push({
    prefix: "",
    stack: (app as unknown as { router: { stack: Layer[] } }).router.stack,
  });

  const found: string[] = [];
  for (const { prefix, stack } of mounts) {
    for (const layer of stack) {
      const { route } = layer;
      if (!route) {
        // A router inside a router would be skipped silently by this walk.
        if (prefix && layer.handle.stack)
          throw new Error(`Nested router under ${prefix}: extend this test`);
        continue;
      }
      for (const method of new Set(route.stack.map((s) => s.method))) {
        const path = `${prefix}${route.path === "/" ? "" : route.path}`;
        const key = `${method.toUpperCase()} ${path}`;
        found.push(key);

        const chain = route.stack.filter((s) => s.method === method);
        if (ACCESS.get(key) !== "own-secret") {
          chain[chain.length - 1]!.handle = (_req, res) => {
            res.status(REACHED).end();
          };
        }
        const first = chain[0]!;
        const original = first.handle;
        first.handle = (req, res, next) => {
          res.setHeader(MATCHED, key);
          return original(req, res, next);
        };
      }
    }
  }
  return { app, found };
};

describe("route access", () => {
  const savedSecrets = {
    metrics: process.env.METRICS_TOKEN,
    mode: process.env.INTERNAL_API_SIGNATURE_MODE,
  };
  let app: Express;
  let found: string[] = [];

  beforeAll(() => {
    delete process.env.METRICS_TOKEN;
    process.env.INTERNAL_API_SIGNATURE_MODE = "off"; // the signature layer has its own tests
    ({ app, found } = buildInstrumentedApp());
  });

  afterAll(() => {
    if (savedSecrets.metrics !== undefined) process.env.METRICS_TOKEN = savedSecrets.metrics;
    if (savedSecrets.mode === undefined) delete process.env.INTERNAL_API_SIGNATURE_MODE;
    else process.env.INTERNAL_API_SIGNATURE_MODE = savedSecrets.mode;
  });

  const token = (role: "USER" | "MODERATOR" | "ADMIN") =>
    generateAccessToken({ id: `access-test-${role}`, email: `${role}@example.test`, role });

  let caller = 0;
  /** One request, from its own address so that rate limits never decide a result. */
  const call = (key: string, bearer?: string) => {
    const [method, pattern] = key.split(" ") as [string, string];
    const path = pattern.replace(/:\w+/g, "sample-id");
    caller += 1;
    const verb = method.toLowerCase() as "get" | "post" | "put" | "patch" | "delete";
    const req = request(app)
      [verb](path)
      .set("X-Forwarded-For", `10.${(caller >> 16) & 255}.${(caller >> 8) & 255}.${caller & 255}`);
    return bearer ? req.set("Authorization", `Bearer ${bearer}`) : req;
  };

  /** Past every guard: the stand-in handler, or the request validation that runs after the guards. */
  const expectReached = (key: string, res: request.Response) => {
    expect({ status: res.status, answeredBy: res.headers[MATCHED] }).toEqual({
      status: expect.any(Number),
      answeredBy: key,
    });
    expect([REACHED, 422]).toContain(res.status);
  };

  it("lists every route in the API, and nothing that no longer exists", () => {
    expect([...found].sort()).toEqual([...ACCESS.keys()].sort());
    expect(new Set(found).size).toBe(found.length);
  });

  // Found by this suite: registration tracking read the body before validation and answered 500.
  it.each([
    ["no body", undefined],
    ["an email that is not text", { email: 12345 }],
  ])("registration with %s is a validation error", async (_label, body) => {
    const req = call("POST /api/v1/auth/register");
    const res = await (body ? req.send(body) : req);
    expect(res.status).toBe(422);
  });

  const of = (...levels: Level[]) =>
    [...ACCESS].filter(([, level]) => levels.includes(level)).map(([key]) => key);
  const forged = jwt.sign(
    { userId: "x", email: "x@example.test", role: "ADMIN" },
    "not-our-secret",
  );

  describe.each(of("signed-in", "staff", "admin"))("%s", (key) => {
    const level = ACCESS.get(key)!;
    const allowed = {
      USER: level === "signed-in",
      MODERATOR: level === "signed-in" || level === "staff",
      ADMIN: true,
    };

    it("refuses a caller with no token or a forged admin token", async () => {
      expect((await call(key)).status).toBe(401);
      expect((await call(key, forged)).status).toBe(401);
    });

    it.each(["USER", "MODERATOR", "ADMIN"] as const)(
      `applies the ${level} rule to %s`,
      async (role) => {
        const res = await call(key, token(role));
        if (allowed[role]) expectReached(key, res);
        else expect(res.status).toBe(403);
      },
    );
  });

  it.each(of("public"))("%s is open to a visitor and to an admin", async (key) => {
    expectReached(key, await call(key));
    expectReached(key, await call(key, token("ADMIN")));
  });

  it.each(of("guest-csrf"))(
    "%s needs a CSRF token from a visitor, not from a signed-in user",
    async (key) => {
      const visitor = await call(key);
      expect(visitor.status).toBe(403);
      expect(visitor.body.message).toMatch(/CSRF/);
      expectReached(key, await call(key, token("USER")));
    },
  );

  it.each(of("own-secret"))(
    "%s refuses callers without its secret, admins included",
    async (key) => {
      for (const bearer of [undefined, token("ADMIN")]) {
        const res = await call(key, bearer);
        // 404 while no metrics token is configured, so the endpoint does not announce itself.
        expect([401, 404]).toContain(res.status);
        expect(res.headers[MATCHED]).toBe(key);
      }
    },
  );
});
