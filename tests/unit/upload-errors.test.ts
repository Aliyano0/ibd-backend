/**
 * Files over the limits must answer 400 with a reason, not 500 (spec 051 §7). Needs no database: the upload
 * middleware refuses the request before any handler runs.
 */
import { describe, expect, it, beforeAll } from "@jest/globals";
import request from "supertest";
import type { Express } from "express";
import { installNoDbAuthStub } from "../helpers/no-db-auth-stub.js";

// Spec 053 §3: this suite only exercises upload middleware, never the database.
installNoDbAuthStub();
const { createApp } = await import("../../src/app.ts");
const { generateAccessToken } = await import("../../src/config/jwt.ts");

const MB = 1024 * 1024;
const jpeg = { filename: "photo.jpg", contentType: "image/jpeg" };

describe("upload limits", () => {
  let app: Express;
  const bearer = (role: "USER" | "ADMIN") =>
    `Bearer ${generateAccessToken({ id: `upload-${role}`, email: `${role}@example.test`, role })}`;

  beforeAll(() => {
    app = createApp();
  });

  // The customer-facing one: a phone photo of a bank receipt easily passes 5 MB.
  it("tells a customer their receipt is over 5MB", async () => {
    const res = await request(app)
      .post("/api/v1/payment/receipts")
      .set("Authorization", bearer("USER"))
      .attach("receipt", Buffer.alloc(5 * MB + 1), jpeg);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe("File size exceeds 5MB limit");
  });

  it("tells an admin a product image is over 10MB", async () => {
    const res = await request(app)
      .post("/api/v1/products/sample-id/images")
      .set("Authorization", bearer("ADMIN"))
      .attach("images", Buffer.alloc(10 * MB + 1), jpeg);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe("File size exceeds 10MB limit");
  });

  it("names the field when a file arrives under the wrong one or there are too many", async () => {
    const res = await request(app)
      .post("/api/v1/products/sample-id/images")
      .set("Authorization", bearer("ADMIN"))
      .attach("photo", Buffer.from("x"), jpeg);

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Too many files, or an unexpected field: photo/);
  });
});
