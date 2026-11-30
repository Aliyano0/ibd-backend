/**
 * Who may call what (spec 048): USER (customer), MODERATOR and ADMIN against the real routers.
 *
 * Only the *role gate* is under test, so every request is built to be refused by validation (422) the moment
 * it passes the gate: 403 = stopped by the role check, 422 = let through and refused for its (deliberately
 * empty) content, 401 = no token. No handler runs, nothing is written. The two REFUNDED cases at the end do run
 * the controller guard, which answers before any database access.
 *
 * The routers are mounted into a small test app rather than `createApp()` (which starts cron jobs).
 */
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { jest } from "@jest/globals";
import { installNoDbAuthStub } from "../helpers/no-db-auth-stub.js";

// Spec 053 §3: this suite tests role gates only; no handler reaches the database.
// Install the minimal user-row stub before the routers are linked.
installNoDbAuthStub();
const { generateAccessToken } = await import("@config/jwt.js");
const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { default: orderRoutes } = await import("@routes/order.routes.js");
const { default: paymentRoutes } = await import("@routes/payment.routes.js");

jest.setTimeout(60_000);

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(API, orderRoutes);
app.use(API, paymentRoutes);
app.use(`${API}/admin`, adminRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const token = (role: "USER" | "MODERATOR" | "ADMIN") =>
  generateAccessToken({ id: `u-${role}`, email: `${role.toLowerCase()}@example.test`, role });
const TOKENS = {
  USER: token("USER"),
  MODERATOR: token("MODERATOR"),
  ADMIN: token("ADMIN"),
} as const;

type Call = { method: "get" | "post" | "put" | "patch" | "delete"; path: string; body?: object };

const call = (c: Call, as?: keyof typeof TOKENS) => {
  const req = request(app)[c.method](`${API}${c.path}`);
  if (as) req.set("Authorization", `Bearer ${TOKENS[as]}`);
  return req.send(c.body ?? {});
};

/** What a moderator is meant to reach — read-only dashboard data, orders, payment verification, wrap marking. */
const STAFF_CALLS: Call[] = [
  { method: "get", path: "/admin/dashboard/stats?period=__bad__" },
  { method: "get", path: "/admin/reports?type=__bad__" },
  { method: "get", path: "/admin/products/low-stock?limit=-5" },
  { method: "get", path: "/admin/orders?page=-1" },
  { method: "put", path: "/admin/orders/x/status", body: {} },
  { method: "put", path: "/admin/orders/x/payment-status", body: {} },
  { method: "patch", path: "/admin/orders/x/items/y/wrapped", body: {} },
  { method: "get", path: "/admin/orders/pending-verification?page=-1" },
  { method: "get", path: "/admin/orders/verification-history?page=-1" },
];

/** Admin only — user management, catalogue, features. */
const ADMIN_ONLY_CALLS: Call[] = [
  { method: "get", path: "/admin/users?page=-1" },
  { method: "put", path: "/admin/users/x/role", body: {} },
  { method: "put", path: "/admin/users/x/status", body: {} },
  { method: "post", path: "/admin/products", body: {} },
  { method: "put", path: "/admin/products/x", body: {} },
  { method: "delete", path: "/admin/products/x" },
  { method: "post", path: "/admin/categories", body: {} },
  { method: "get", path: "/admin/features" },
  { method: "patch", path: "/admin/features/giftWrap", body: {} },
];

const label = (c: Call) => `${c.method.toUpperCase()} ${c.path.split("?")[0]}`;

describe("role gate (spec 048)", () => {
  describe.each(STAFF_CALLS.map((c) => [label(c), c] as const))("staff route %s", (_n, c) => {
    it("refuses a visitor with 401", async () => {
      expect((await call(c)).status).toBe(401);
    });
    it("refuses a customer with 403", async () => {
      expect((await call(c, "USER")).status).toBe(403);
    });
    it("lets a moderator through the gate", async () => {
      const status = (await call(c, "MODERATOR")).status;
      expect([401, 403]).not.toContain(status);
    });
    it("lets an admin through the gate", async () => {
      const status = (await call(c, "ADMIN")).status;
      expect([401, 403]).not.toContain(status);
    });
  });

  describe.each(ADMIN_ONLY_CALLS.map((c) => [label(c), c] as const))(
    "admin-only route %s",
    (_n, c) => {
      it("refuses a visitor with 401", async () => {
        expect((await call(c)).status).toBe(401);
      });
      it("refuses a customer with 403", async () => {
        expect((await call(c, "USER")).status).toBe(403);
      });
      it("refuses a moderator with 403", async () => {
        expect((await call(c, "MODERATOR")).status).toBe(403);
      });
    },
  );

  describe("admin passes the admin-only gate (validation-refused calls only; nothing runs)", () => {
    it.each([
      { method: "put", path: "/admin/users/x/role", body: {} },
      { method: "post", path: "/admin/products", body: {} },
      { method: "patch", path: "/admin/features/giftWrap", body: {} },
    ] as Call[])("$method $path", async (c) => {
      expect((await call(c, "ADMIN")).status).toBe(422);
    });
  });

  describe("refunds stay with the admin", () => {
    it("a moderator cannot mark an order REFUNDED", async () => {
      const res = await call(
        { method: "put", path: "/admin/orders/x/status", body: { status: "REFUNDED" } },
        "MODERATOR",
      );
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/only an admin/i);
    });
    it("a moderator cannot mark a payment REFUNDED", async () => {
      const res = await call(
        {
          method: "put",
          path: "/admin/orders/x/payment-status",
          body: { paymentStatus: "REFUNDED" },
        },
        "MODERATOR",
      );
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/only an admin/i);
    });
  });

  it("the role enum accepts MODERATOR when an admin changes a role", async () => {
    const { updateUserRoleSchema } = await import("@validators/admin.validator.js");
    expect(updateUserRoleSchema.safeParse({ role: "MODERATOR" }).success).toBe(true);
    expect(updateUserRoleSchema.safeParse({ role: "SUPERUSER" }).success).toBe(false);
  });
});
