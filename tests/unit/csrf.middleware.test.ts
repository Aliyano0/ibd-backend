/**
 * CSRF middleware tests (Spec 041 §7.2 / findings H2, M3).
 *
 * H2: the hard-coded fallback secret was removed, so the module now refuses to
 * load without a configured `CSRF_SECRET`. M3: `crypto.timingSafeEqual` throws
 * `RangeError` on length mismatch, which surfaced as a 500 — the tests below pin
 * the correct 403 and, crucially, that a wrong-length signature cannot
 * distinguish itself from a wrong-value one.
 */

import fs from "fs";
import path from "path";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
// In Jest's ESM mode `jest` is not a global — only hoisted `jest.mock` calls are
// transformed. Runtime helpers such as `resetModules()` must be imported.
import { jest } from "@jest/globals";
import jwt from "jsonwebtoken";
import { generateAccessToken } from "@config/jwt.js";

// Silence the logger for this suite only. Every rejected request intentionally
// passes through the real `errorHandler`, which logs at `error` level — without
// this the run is buried in stack traces (and writes throwaway log files).
// Automock (no factory) avoids referencing hoisted bindings inside a factory.
jest.mock("@utils/logger.js");
import {
  generateCsrfToken,
  provideCsrfToken,
  verifyCsrfToken,
  optionalCsrfProtection,
} from "@middleware/csrf.middleware.js";
import { errorHandler } from "@middleware/error.middleware.js";

/** Mirrors `src/routes/csrf.routes.ts` + a state-changing route. */
const buildApp = () => {
  const app = express();
  app.use(cookieParser());
  app.get("/csrf-token", provideCsrfToken);
  app.post("/protected", verifyCsrfToken, (_req, res) => {
    res.json({ success: true });
  });
  app.use(errorHandler);
  return app;
};

describe("CSRF middleware (spec 041 H2 / M3)", () => {
  const app = buildApp();

  it("issues a token plus its HMAC signature", async () => {
    const response = await request(app).get("/csrf-token").expect(200);

    expect(response.body.success).toBe(true);
    expect(response.body.csrfToken).toMatch(/^[a-f0-9]{64}$/);
    expect(response.body.csrfSignature).toMatch(/^[a-f0-9]{64}$/);
    // The signature must not be derivable from the token alone by the client.
    expect(response.body.csrfSignature).not.toBe(response.body.csrfToken);
  });

  it("accepts a correctly signed token", async () => {
    const issued = await request(app).get("/csrf-token").expect(200);

    await request(app)
      .post("/protected")
      .set("X-XSRF-TOKEN", issued.body.csrfToken)
      .set("X-XSRF-SIGNATURE", issued.body.csrfSignature)
      .expect(200);
  });

  it("rejects a request with no token", async () => {
    const response = await request(app).post("/protected").expect(403);
    expect(response.body.success).toBe(false);
  });

  it("rejects a token signed with a different value", async () => {
    await request(app)
      .post("/protected")
      .set("X-XSRF-TOKEN", generateCsrfToken())
      .set("X-XSRF-SIGNATURE", "f".repeat(64))
      .expect(403);
  });

  it("M3: rejects a non-hex signature without throwing (would have been a 500)", async () => {
    // 64 chars but not a valid HMAC — same length, wrong bytes.
    await request(app)
      .post("/protected")
      .set("X-XSRF-TOKEN", generateCsrfToken())
      .set("X-XSRF-SIGNATURE", "z".repeat(64))
      .expect(403);
  });

  it("M3: rejects a wrong-length signature instead of raising RangeError", async () => {
    // The regression case: timingSafeEqual throws when buffer lengths differ,
    // which previously escaped as an unhandled error (500). A 403 keeps the
    // failure shape identical to every other invalid signature.
    for (const badSignature of ["short", "", "a".repeat(63), "a".repeat(65)]) {
      const response = await request(app)
        .post("/protected")
        .set("X-XSRF-TOKEN", generateCsrfToken())
        .set("X-XSRF-SIGNATURE", badSignature)
        .expect(403);

      expect(response.body.success).toBe(false);
    }
  });

  it("skips verification for safe methods", async () => {
    const app2 = express();
    app2.get("/read", verifyCsrfToken, (_req, res) => res.json({ success: true }));
    app2.use(errorHandler);

    await request(app2).get("/read").expect(200);
  });

  it("H2: the module refuses to load when CSRF_SECRET is missing or too short", async () => {
    const original = process.env.CSRF_SECRET;

    try {
      for (const invalid of [undefined, "", "too-short"]) {
        jest.resetModules();
        if (invalid === undefined) {
          delete process.env.CSRF_SECRET;
        } else {
          process.env.CSRF_SECRET = invalid;
        }

        await expect(import("@middleware/csrf.middleware.js")).rejects.toThrow(
          /CSRF_SECRET must be set/,
        );
      }
    } finally {
      process.env.CSRF_SECRET = original;
      jest.resetModules();
    }
  });

  it("spec 053 §7: skips CSRF only for a bearer token that verifies", async () => {
    const app2 = express();
    app2.use(cookieParser());
    app2.post("/optional", optionalCsrfProtection, (_req, res) => res.json({ success: true }));
    app2.use(errorHandler);

    const valid = generateAccessToken({
      id: "u1",
      email: "u1@example.test",
      role: "USER",
    });
    await request(app2).post("/optional").set("Authorization", `Bearer ${valid}`).expect(200);

    const forged = jwt.sign(
      { userId: "u1", email: "u1@example.test", role: "ADMIN" },
      "not-our-secret",
    );
    await request(app2).post("/optional").set("Authorization", `Bearer ${forged}`).expect(403);

    // A bearer-shaped string that is not a JWT must not bypass the check either.
    await request(app2).post("/optional").set("Authorization", "Bearer nonsense").expect(403);
  });

  it("H2: the public fallback secret no longer exists in the source", async () => {
    // Locks the finding: reintroducing a shared literal would silently make every
    // guest-checkout CSRF token forgeable, so assert it stays deleted.
    const source = fs.readFileSync(
      path.join(process.cwd(), "src/middleware/csrf.middleware.ts"),
      "utf8",
    );

    expect(source).not.toContain("your-csrf-secret-change-in-production");
    expect(source).toMatch(/process\.env\.CSRF_SECRET/);
  });
});
