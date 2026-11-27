/**
 * Variant images: upload, add by URL, list, update, delete, and what the upload refuses.
 *
 * Cloudinary is replaced with a stand-in, so nothing leaves the machine even when a developer's `.env` holds real
 * credentials. The app is imported after the stand-in is registered (ES modules).
 */
import { jest, expect, it, beforeAll, afterAll, beforeEach, describe } from "@jest/globals";
import request from "supertest";
import type { Express } from "express";
import DatabaseClient from "@config/database.js";
import { describeDb } from "../helpers/db-availability.js";
import { createTestUser } from "../helpers/auth.js";

let uploads = 0;
const uploadStream = jest.fn(
  (_options: unknown, done: (error: undefined, result: object) => void) => ({
    end: () => {
      uploads += 1;
      done(undefined, {
        secure_url: `https://res.cloudinary.com/test/image/upload/v1/ibd/variants/image-${uploads}.jpg`,
        public_id: `ibd/variants/image-${uploads}`,
        width: 800,
        height: 600,
        format: "jpg",
      });
    },
  }),
);
jest.unstable_mockModule("../../src/config/cloudinary.ts", () => ({
  cloudinary: { uploader: { upload_stream: uploadStream, destroy: jest.fn(), rename: jest.fn() } },
}));

/** Content is never decoded: the upload is faked, and the server's filter reads the declared type and the size. */
const picture = Buffer.from("not-really-a-jpeg");
const jpeg = (filename = "photo.jpg") => ({ filename, contentType: "image/jpeg" });

describeDb("Variant Image Management", () => {
  let app: Express;
  let adminToken: string;
  let productId: string;
  let variantId: string;

  const asAdmin = (test: request.Test) => test.set("Authorization", `Bearer ${adminToken}`);
  const uploadTo = (id: string) => request(app).post(`/api/v1/admin/variants/${id}/images`);
  const addByUrl = async (url: string, extra: object = {}) => {
    const res = await asAdmin(request(app).post("/api/v1/variant-images"))
      .send({ variantId, url, ...extra })
      .expect(201);
    return res.body.data as { id: string; displayOrder: number; altText: string | null };
  };
  const makeVariant = async (label: string) => {
    const prisma = await DatabaseClient.connect();
    return prisma.productVariant.create({
      data: {
        productId,
        name: `Image test ${label}`,
        sku: `IMG-${label}-${Date.now()}`,
        price: 250,
        attributes: JSON.stringify({ size: label }),
      },
    });
  };

  beforeAll(async () => {
    app = (await import("../../src/app.ts")).createApp();
    adminToken = (await createTestUser("ADMIN", "test-admin-image@example.com")).token;

    const prisma = await DatabaseClient.connect();
    const stamp = Date.now();
    const product = await prisma.product.create({
      data: {
        name: "Test Product for Images",
        slug: `test-product-images-${stamp}`,
        sku: `IMG-PRODUCT-${stamp}`,
        price: 250,
        hasVariants: true,
      },
    });
    productId = product.id;
    variantId = (await makeVariant("main")).id;
    // Loading the app happens in here (it must come after the stand-in), and compiling it takes a while when
    // every worker is busy.
  }, 60_000);

  afterAll(async () => {
    const prisma = await DatabaseClient.connect();
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    await DatabaseClient.disconnect();
  });

  beforeEach(() => {
    uploadStream.mockClear();
  });

  describe("uploading files", () => {
    it("uploads one image and saves its address on the variant", async () => {
      const res = await asAdmin(uploadTo(variantId)).attach("images", picture, jpeg()).expect(201);

      expect(uploadStream).toHaveBeenCalledTimes(1);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({ variantId });
      expect(res.body.data[0].url).toContain("res.cloudinary.com/test/");
    });

    it("uploads several images in one request", async () => {
      const res = await asAdmin(uploadTo(variantId))
        .attach("images", picture, jpeg("one.jpg"))
        .attach("images", picture, jpeg("two.jpg"))
        .expect(201);

      expect(res.body.data).toHaveLength(2);
    });

    it("refuses a caller who is not signed in, before anything is uploaded", async () => {
      await uploadTo(variantId).attach("images", picture, jpeg()).expect(401);
      expect(uploadStream).not.toHaveBeenCalled();
    });

    it("answers 404 for a variant that does not exist", async () => {
      await asAdmin(uploadTo("no-such-variant")).attach("images", picture, jpeg()).expect(404);
    });

    it("asks for a file when none is sent", async () => {
      await asAdmin(uploadTo(variantId)).expect(400);
    });

    it("refuses a file that is not a JPEG, PNG or WebP image", async () => {
      const res = await asAdmin(uploadTo(variantId))
        .attach("images", picture, { filename: "notes.txt", contentType: "text/plain" })
        .expect(400);

      expect(res.body.message).toMatch(/Invalid file type/);
      expect(uploadStream).not.toHaveBeenCalled();
    });

    it.each(["image/png", "image/webp"])("accepts %s", async (contentType) => {
      await asAdmin(uploadTo(variantId))
        .attach("images", picture, { filename: "photo", contentType })
        .expect(201);
    });

    it("refuses an image over 10 MB with a clear client error", async () => {
      const res = await asAdmin(uploadTo(variantId))
        .attach("images", Buffer.alloc(10 * 1024 * 1024 + 1), jpeg("huge.jpg"))
        .expect(400);

      expect(res.body.message).toMatch(/10MB/);
      expect(uploadStream).not.toHaveBeenCalled();
    });

    it("refuses more than five files with a clear client error", async () => {
      let upload = asAdmin(uploadTo(variantId));
      for (let i = 0; i < 6; i += 1) upload = upload.attach("images", picture, jpeg(`${i}.jpg`));

      const res = await upload.expect(400);
      expect(res.body.success).toBe(false);
      expect(uploadStream).not.toHaveBeenCalled();
    });
  });

  describe("images added by address", () => {
    it("keeps the given text and position", async () => {
      const image = await addByUrl("https://example.com/custom.jpg", {
        altText: "Custom description",
        displayOrder: 5,
      });

      expect(image).toMatchObject({ altText: "Custom description", displayOrder: 5 });
    });

    it("defaults the position to 0", async () => {
      expect((await addByUrl("https://example.com/default.jpg")).displayOrder).toBe(0);
    });

    it("requires an address", async () => {
      await asAdmin(request(app).post("/api/v1/variant-images")).send({ variantId }).expect(422);
    });

    it("lists a variant's images in display order", async () => {
      const res = await request(app).get(`/api/v1/variants/${variantId}/images`).expect(200);

      const orders = res.body.data.map((i: { displayOrder: number }) => i.displayOrder);
      expect(orders.length).toBeGreaterThan(1);
      expect(orders).toEqual([...orders].sort((a: number, b: number) => a - b));
    });

    it("lists nothing for a variant without images", async () => {
      const empty = await makeVariant("empty");
      const res = await request(app).get(`/api/v1/variants/${empty.id}/images`).expect(200);

      expect(res.body.data).toEqual([]);
    });

    it("updates the text and position", async () => {
      const image = await addByUrl("https://example.com/to-update.jpg");

      const res = await asAdmin(request(app).put(`/api/v1/variant-images/${image.id}`))
        .send({ altText: "Updated text", displayOrder: 10 })
        .expect(200);

      expect(res.body.data).toMatchObject({ altText: "Updated text", displayOrder: 10 });
    });

    it("deletes an image", async () => {
      const image = await addByUrl("https://example.com/to-delete.jpg");

      const res = await asAdmin(request(app).delete(`/api/v1/variant-images/${image.id}`)).expect(
        200,
      );

      expect(res.body.data.message).toContain("deleted");
      const prisma = await DatabaseClient.connect();
      expect(await prisma.productVariantImage.findUnique({ where: { id: image.id } })).toBeNull();
    });

    it.each(["put", "delete"] as const)("answers 404 to %s on a missing image", async (method) => {
      await asAdmin(request(app)[method]("/api/v1/variant-images/no-such-image"))
        .send({ altText: "x" })
        .expect(404);
    });
  });
});
