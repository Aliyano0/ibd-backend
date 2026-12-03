/**
 * Spec 059 (full-app test campaign): a malformed request is the caller's mistake, not ours.
 *
 * Found by the security pass: a body that is not valid JSON and a URL with broken %-encoding both answered
 * 500 INTERNAL_ERROR (in development with the parser's own message). Junk traffic then counted on the 5xx
 * alerts. Both must be a plain 400 INVALID_INPUT that says nothing about the parser.
 */
import express from "express";
import request from "supertest";
import { jest } from "@jest/globals";

jest.mock("@utils/logger.js");

import { errorHandler, notFoundHandler } from "@middleware/error.middleware.js";

const buildApp = () => {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.post("/echo", (req, res) => {
    res.json({ ok: true, body: req.body });
  });
  app.get("/products/:id", (req, res) => {
    res.json({ id: req.params.id });
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

describe("malformed requests answer 400, not 500 (spec 059)", () => {
  const app = buildApp();

  it.each([
    ["truncated JSON", '{"items": ['],
    ["not JSON at all", "items=1"],
    ["trailing garbage", '{"a":1}}'],
  ])("%s body -> 400 INVALID_INPUT without parser text", async (_label, body) => {
    const response = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send(body)
      .expect(400);

    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("INVALID_INPUT");
    expect(response.body.message).toBe("The request could not be read");
    expect(JSON.stringify(response.body)).not.toMatch(/JSON|Unexpected|position/);
  });

  it("broken %-encoding in a route parameter -> 400", async () => {
    const response = await request(app).get("/products/%E0%A4%A").expect(400);
    expect(response.body.error.code).toBe("INVALID_INPUT");
  });

  it("a valid request is untouched", async () => {
    const response = await request(app).post("/echo").send({ a: 1 }).expect(200);
    expect(response.body.body).toEqual({ a: 1 });
    await request(app).get("/products/abc").expect(200);
  });
});
