/**
 * Raw-body capture tests (Spec 041 §7.1 / findings H1).
 *
 * These lock in the property the webhook signature check depends on: the bytes
 * we hash are the bytes that arrived — *not* a re-serialization of the parsed
 * object. That distinction is the whole reason this middleware exists, so the
 * first test asserts the two genuinely differ for a realistic payload.
 */

import express from "express";
import request from "supertest";
import { captureRawBody } from "@middleware/raw-body.middleware.js";

/** Mirrors how `src/app.ts` wires the parser. */
const buildApp = () => {
  const app = express();
  app.use(express.json({ limit: "10mb", verify: captureRawBody }));
  app.post("/echo", (req, res) => {
    res.json({
      raw: req.rawBody ? req.rawBody.toString("utf8") : null,
      byteLength: req.rawBody ? req.rawBody.length : null,
      isBuffer: Buffer.isBuffer(req.rawBody),
      parsed: req.body,
    });
  });
  return app;
};

describe("captureRawBody (spec 041 H1 / §7.1)", () => {
  const app = buildApp();

  it("preserves the exact bytes, including whitespace and key order", async () => {
    // Deliberately unlike JSON.stringify(): extra spaces, a trailing-space key
    // separator and a key order that a re-serialization would not reproduce.
    const exactBody =
      '{"amount":1649,   "currency":"PKR","metadata":{"order_reference":"IBD-1001"}}';

    const response = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send(exactBody)
      .expect(200);

    expect(response.body.raw).toBe(exactBody);

    // The payload that would be hashed if we re-serialized instead — proving the
    // two are NOT interchangeable, which is the failure this guards against.
    expect(JSON.stringify(response.body.parsed)).not.toBe(exactBody);
  });

  it("exposes rawBody as a Buffer whose length matches the sent bytes", async () => {
    const exactBody = '{"hello":"world"}';

    const response = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send(exactBody)
      .expect(200);

    expect(response.body.isBuffer).toBe(true);
    expect(response.body.byteLength).toBe(Buffer.byteLength(exactBody, "utf8"));
  });

  it("preserves multi-byte UTF-8 content (names are customer-entered)", async () => {
    const exactBody = JSON.stringify({ name: "محمد اقبال", city: "لاہور" });

    const response = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send(exactBody)
      .expect(200);

    expect(response.body.raw).toBe(exactBody);
    expect(response.body.byteLength).toBe(Buffer.byteLength(exactBody, "utf8"));
  });

  it("captures a large body within the parser limit", async () => {
    const exactBody = JSON.stringify({ blob: "x".repeat(200_000) });

    const response = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send(exactBody)
      .expect(200);

    expect(response.body.byteLength).toBe(Buffer.byteLength(exactBody, "utf8"));
  });

  it("leaves rawBody undefined when there is no JSON body to parse", async () => {
    const response = await request(app).post("/echo").expect(200);

    // Documented behaviour: routes that require raw bytes (the webhook handler)
    // must treat a missing rawBody as fail-closed rather than hashing nothing.
    expect(response.body.raw).toBeNull();
    expect(response.body.byteLength).toBeNull();
  });
});
