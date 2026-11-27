/**
 * Spec 041 §12.5 (D2) — `error.reference` on every error response.
 *
 * D2 exists so that "the payment didn't work" becomes a one-line diagnosis: the
 * customer reads a reference off the failure screen, support greps the request id
 * and lands on the exact log line. The frontend already renders it (frontend §8.3),
 * so until the backend emitted the field that line was silently blank — the failure
 * was traceable from our logs but not from the customer's screen.
 *
 * Pinned here:
 *  · a typed `ApiError` response carries the reference
 *  · so does an unexpected 500 and the 404 handler — D2 says *every* error response
 *  · the reference is the request id **and nothing more**: no stack, no gateway id
 *  · it is per-request, not a constant
 *  · it is absent entirely when no request id was assigned, so the UI can never
 *    render a blank "Reference:" line
 */

import express from "express";
import request from "supertest";
// In Jest's ESM mode `jest` is not a global; only hoisted `jest.mock` calls are
// transformed, so runtime helpers must be imported.
import { jest } from "@jest/globals";

// Every rejection below intentionally runs the real `errorHandler`, which logs at
// `error` level. Automock (no factory) keeps the run readable and avoids
// referencing hoisted bindings inside a factory — the same convention as
// csrf.middleware.test.ts.
jest.mock("@utils/logger.js");

import { errorHandler, notFoundHandler } from "@middleware/error.middleware.js";
import { requestIdMiddleware } from "@middleware/logging.middleware.js";
import { ApiError } from "@utils/errors.js";
import { sendError } from "@utils/response.js";

/** A v4 uuid, which is what `requestIdMiddleware` assigns. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * `res.set` runs before the handler throws, so the response carries the id this
 * particular request had. Assertions compare against that header rather than only
 * checking the shape, because a constant (or another request's id) would pass a
 * shape check.
 *
 * `withRequestId: false` models a mounting mistake — the decorator did not run.
 */
const buildApp = (withRequestId = true) => {
  const app = express();
  if (withRequestId) app.use(requestIdMiddleware);

  app.get("/typed-error", (req, res) => {
    if (req.id) res.set("X-Test-Request-Id", req.id);
    throw new ApiError(402, "AMOUNT_MISMATCH", "We could not verify the payment amount.", {
      orderId: "ord_1",
    });
  });

  app.get("/unexpected-error", (req, res) => {
    if (req.id) res.set("X-Test-Request-Id", req.id);
    throw new Error("kaboom — an internal detail that must not leak");
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

describe("error.reference (spec 041 §12.5 D2)", () => {
  const app = buildApp();

  it("carries the request id on a typed ApiError response", async () => {
    const response = await request(app).get("/typed-error").expect(402);

    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("AMOUNT_MISMATCH");
    expect(response.body.error.reference).toBe(response.headers["x-test-request-id"]);
    expect(response.body.error.reference).toMatch(UUID_V4);
  });

  it("carries it on an unexpected 500 as well", async () => {
    const response = await request(app).get("/unexpected-error").expect(500);

    expect(response.body.error.reference).toBe(response.headers["x-test-request-id"]);
  });

  it("carries it on the 404 route-not-found handler", async () => {
    const response = await request(app).get("/nothing-here").expect(404);

    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(response.body.error.reference).toMatch(UUID_V4);
  });

  it("is per-request, not a constant", async () => {
    const first = await request(app).get("/typed-error").expect(402);
    const second = await request(app).get("/typed-error").expect(402);

    expect(first.body.error.reference).not.toBe(second.body.error.reference);
  });

  it("is the request id only — never a stack or an internal detail", async () => {
    // Production is the mode that matters: that is when a customer can actually
    // read the field off the screen, and also when the envelope must reveal least.
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";

    try {
      const response = await request(app).get("/unexpected-error").expect(500);

      expect(response.body.error.reference).toMatch(UUID_V4);
      expect(response.body.error.details).toBeUndefined();
      expect(JSON.stringify(response.body)).not.toContain("kaboom");
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it("is absent entirely when no request id was assigned", async () => {
    const bare = buildApp(false);
    const response = await request(bare).get("/typed-error").expect(402);

    expect(response.body.error.code).toBe("AMOUNT_MISMATCH");
    // `'reference' in error`, not `toBeUndefined()`: the latter cannot tell an
    // absent key from one explicitly set to `undefined`, and that difference is
    // exactly what decides whether the UI renders a blank "Reference:" line.
    expect("reference" in response.body.error).toBe(false);

    // The unit-level version of the same rule, for a caller that never had a
    // request (e.g. a job or a direct helper call).
    let captured: { error?: Record<string, unknown> } = {};
    const fakeRes = {
      status: () => ({
        json: (body: unknown) => {
          captured = body as { error?: Record<string, unknown> };
          return body;
        },
      }),
    } as unknown as Parameters<typeof sendError>[0];

    sendError(fakeRes, 500, "boom", "INTERNAL_ERROR");

    expect("reference" in (captured.error ?? {})).toBe(false);
  });
});
