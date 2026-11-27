/**
 * Per-email guard on guest order tracking (spec 046): only FAILED lookups count, per target email,
 * so rotating IPs cannot keep guessing short order numbers against one customer's address —
 * while a customer who finds their order is never locked out.
 */
import { describe, it, expect } from "@jest/globals";
import express from "express";
import request from "supertest";
import { guestOrderTrackingEmailLimiter } from "@middleware/rateLimiter.js";

const buildApp = () => {
  const app = express();
  app.use(express.json());
  app.post("/track", guestOrderTrackingEmailLimiter, (req, res) => {
    // "IBD-OK000" stands in for a successful lookup
    res
      .status(req.body.orderNumber === "IBD-OK000" ? 200 : 404)
      .json({ ok: req.body.orderNumber === "IBD-OK000" });
  });
  return app;
};

describe("guestOrderTrackingEmailLimiter", () => {
  it("blocks the 11th failed lookup for one email, whatever the case, but not another email", async () => {
    const app = buildApp();
    for (let i = 0; i < 10; i++) {
      await request(app)
        .post("/track")
        .send({
          email: i % 2 ? "Sara@Example.com" : "sara@example.com",
          orderNumber: `IBD-AA${100 + i}`,
        })
        .expect(404);
    }
    const blocked = await request(app)
      .post("/track")
      .send({ email: "SARA@example.com", orderNumber: "IBD-AA999" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMIT_EXCEEDED");

    await request(app)
      .post("/track")
      .send({ email: "other@example.com", orderNumber: "IBD-AA999" })
      .expect(404);
  });

  it("does not count successful lookups", async () => {
    const app = buildApp();
    for (let i = 0; i < 15; i++) {
      await request(app)
        .post("/track")
        .send({ email: "happy@example.com", orderNumber: "IBD-OK000" })
        .expect(200);
    }
  });
});
