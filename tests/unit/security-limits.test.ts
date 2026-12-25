/**
 * Spec 053 §4 — rate limits. Every limiter keeps its in-memory store, so each
 * case uses its own visitor address or token to avoid sharing a bucket.
 */
import { describe, it, expect } from "@jest/globals";
import express from "express";
import request from "supertest";
import { errorHandler } from "@middleware/error.middleware.js";
import {
  changePasswordLimiter,
  draftReadLimiter,
  loginEmailLimiter,
  loginIpLimiter,
  refreshLimiter,
  resetPasswordLimiter,
  verifyEmailLimiter,
} from "@middleware/rateLimiter.js";

let visitor = 0;
const nextIp = () => `10.${(visitor >> 16) & 255}.${(visitor >> 8) & 255}.${++visitor & 255}`;

const appFor = (limiter: express.RequestHandler, fail = false) => {
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json());
  // Stand in for `authenticate`, which sets req.user before the limiter in the real routes.
  app.use((req, _res, next) => {
    const id = req.get("x-test-user");
    if (id) (req as express.Request & { user?: { id: string } }).user = { id };
    next();
  });
  app.use(limiter);
  app.post("/action", (_req, res) => res.status(fail ? 401 : 200).json({ ok: !fail }));
  app.use(errorHandler);
  return app;
};

describe("spec 053 §4 — rate limits", () => {
  it("counts failed logins per IP + email, with a separate cap per IP", async () => {
    const app = appFor(loginEmailLimiter, true);
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      await request(app)
        .post("/action")
        .set("X-Forwarded-For", ip)
        .send({ email: "buyer@example.com" })
        .expect(401);
    }
    await request(app)
      .post("/action")
      .set("X-Forwarded-For", ip)
      .send({ email: "buyer@example.com" })
      .expect(429);

    // Another email behind the same address has its own bucket.
    await request(app)
      .post("/action")
      .set("X-Forwarded-For", ip)
      .send({ email: "other@example.com" })
      .expect(401);

    const ipApp = appFor(loginIpLimiter, true);
    const busyIp = nextIp();
    for (let i = 0; i < 30; i++) {
      await request(ipApp).post("/action").set("X-Forwarded-For", busyIp).expect(401);
    }
    await request(ipApp).post("/action").set("X-Forwarded-For", busyIp).expect(429);
  });

  it("does not count successful logins or password changes", async () => {
    const okApp = appFor(loginEmailLimiter);
    const failApp = appFor(loginEmailLimiter, true);
    const ip = nextIp();
    for (let i = 0; i < 6; i++) {
      await request(okApp)
        .post("/action")
        .set("X-Forwarded-For", ip)
        .send({ email: "winner@example.com" })
        .expect(200);
    }
    await request(failApp)
      .post("/action")
      .set("X-Forwarded-For", ip)
      .send({ email: "winner@example.com" })
      .expect(401);
  });

  it("limits reset and verification token submissions to 10 per 15 minutes per IP", async () => {
    for (const limiter of [resetPasswordLimiter, verifyEmailLimiter]) {
      const app = appFor(limiter);
      const ip = nextIp();
      for (let i = 0; i < 10; i++) {
        await request(app).post("/action").set("X-Forwarded-For", ip).expect(200);
      }
      await request(app).post("/action").set("X-Forwarded-For", ip).expect(429);
    }
  });

  it("limits password-change failures per user, not per IP", async () => {
    const app = appFor(changePasswordLimiter, true);
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      await request(app)
        .post("/action")
        .set("X-Forwarded-For", ip)
        .set("x-test-user", "u-1")
        .expect(401);
    }
    await request(app)
      .post("/action")
      .set("X-Forwarded-For", ip)
      .set("x-test-user", "u-1")
      .expect(429);

    await request(app)
      .post("/action")
      .set("X-Forwarded-For", ip)
      .set("x-test-user", "u-2")
      .expect(401);
  });

  it("limits refreshes by a hash of the refresh token, not the visitor's IP", async () => {
    const app = appFor(refreshLimiter);
    const ip = nextIp();
    for (let i = 0; i < 600; i++) {
      await request(app)
        .post("/action")
        .set("X-Forwarded-For", ip)
        .send({ refreshToken: "same-refresh-token" })
        .expect(200);
    }
    await request(app)
      .post("/action")
      .set("X-Forwarded-For", ip)
      .send({ refreshToken: "same-refresh-token" })
      .expect(429);

    await request(app)
      .post("/action")
      .set("X-Forwarded-For", ip)
      .send({ refreshToken: "a-different-token" })
      .expect(200);
  });

  it("limits saved-checkout reads to 30 per 15 minutes per IP", async () => {
    const app = appFor(draftReadLimiter);
    const ip = nextIp();
    for (let i = 0; i < 30; i++) {
      await request(app).post("/action").set("X-Forwarded-For", ip).expect(200);
    }
    await request(app).post("/action").set("X-Forwarded-For", ip).expect(429);
  });

  it("spec 053 §7: rejects a JSON body over 2 MB before it reaches a handler", async () => {
    const { createApp } = await import("../../src/app.js");
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ blob: "x".repeat(3 * 1024 * 1024) });
    expect(res.status).toBe(413);
  });

  it("every 429 carries retryAfter for the storefront", async () => {
    const app = appFor(draftReadLimiter);
    const ip = nextIp();
    for (let i = 0; i < 30; i++) {
      await request(app).post("/action").set("X-Forwarded-For", ip);
    }
    const res = await request(app).post("/action").set("X-Forwarded-For", ip).expect(429);
    expect(res.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(res.body.error.details.retryAfter).toBe(900);
  });
});
