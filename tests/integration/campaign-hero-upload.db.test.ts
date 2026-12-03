/**
 * Spec 054 FE 3 — `POST /admin/campaigns/hero-image`: admin only, one image, returns the Cloudinary address.
 * Cloudinary itself is replaced by a fake (no network); everything else is the real router and middleware.
 */
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { beforeAll, afterAll, beforeEach, expect, it, jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(60_000);
announceSkippedDbSuite("campaign-hero-upload.db");

const uploadImage = jest.fn(async (..._args: unknown[]) => ({
  url: "https://res.cloudinary.com/demo/image/upload/ibd/campaigns/hero.jpg",
  publicId: "ibd/campaigns/hero",
  width: 2400,
  height: 900,
  format: "jpg",
}));
jest.unstable_mockModule("@services/upload.service.js", () => ({
  UploadService: { uploadImage },
}));

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(`${API}/admin`, adminRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

describeDb("Campaign hero upload (spec 054 FE 3)", () => {
  const runId = `hero${Date.now().toString(36)}`;
  let admin: TestUser;
  let customer: TestUser;
  const url = `${API}/admin/campaigns/hero-image`;

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${runId}-admin@example.test`);
    customer = await createTestUser("USER", `${runId}-user@example.test`);
  });
  beforeEach(() => uploadImage.mockClear());
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: runId } } });
    await DatabaseClient.disconnect();
  });

  it("H1 uploads an image for an admin and returns its address", async () => {
    const res = await request(app)
      .post(url)
      .set("Authorization", admin.bearer)
      .attach("image", PNG, { filename: "hero.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    expect(res.body.data.url).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    // Folder "campaigns", no AI analysis, a wide hero size.
    expect(uploadImage.mock.calls[0]?.slice(1)).toEqual(["campaigns", false, 2400]);
  });

  it("H2 refuses a request with no file", async () => {
    const res = await request(app).post(url).set("Authorization", admin.bearer);
    expect(res.status).toBe(400);
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it("H3 refuses a file that is not an image type", async () => {
    const res = await request(app)
      .post(url)
      .set("Authorization", admin.bearer)
      .attach("image", Buffer.from("not an image"), {
        filename: "x.txt",
        contentType: "text/plain",
      });
    expect(res.status).toBe(400);
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it("H4 refuses a shopper and a signed-out visitor", async () => {
    const asCustomer = await request(app)
      .post(url)
      .set("Authorization", customer.bearer)
      .attach("image", PNG, { filename: "hero.png", contentType: "image/png" });
    expect(asCustomer.status).toBe(403);
    const anonymous = await request(app)
      .post(url)
      .attach("image", PNG, { filename: "hero.png", contentType: "image/png" });
    expect(anonymous.status).toBe(401);
    expect(uploadImage).not.toHaveBeenCalled();
  });
});
