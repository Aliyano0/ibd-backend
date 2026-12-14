/**
 * Spec 067 — what the storefront's category pages rely on: fixed addresses, a list order without gaps between pages,
 * counts of visible products, and reserved page names. Drives the real routers; local `ibd_test` only (`describeDb`).
 */
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { afterAll, beforeAll, expect, it, jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { cache } from "@utils/cache.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(60_000);
announceSkippedDbSuite("seo-support.db");

const { errorHandler } = await import("@middleware/error.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { default: productRoutes } = await import("@routes/product.routes.js");
const { RESERVED_SLUGS } = await import("@services/campaign.service.js");

const API = "/api/v1";
const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(API, productRoutes);
app.use(`${API}/admin`, adminRoutes);
app.use(errorHandler);

describeDb("Category pages support (spec 067)", () => {
  const run = `seo${Date.now().toString(36)}`;
  const COUNT = 30;
  let admin: TestUser;
  let parentId = "";
  let childId = "";
  let productId = "";

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${run}@example.test`);
    const parent = await prisma.category.create({
      data: { name: `${run} top`, slug: `${run}-top` },
    });
    const child = await prisma.category.create({
      data: { name: `${run} sub`, slug: `${run}-sub`, parentId: parent.id },
    });
    parentId = parent.id;
    childId = child.id;
    // One moment for all of them, as after a bulk import: nothing but the id can tell them apart
    const createdAt = new Date("2026-01-01T00:00:00Z");
    for (let i = 0; i < COUNT; i++) {
      const product = await prisma.product.create({
        data: {
          name: `${run} item ${i}`,
          slug: `${run}-item-${i}`,
          sku: `${run}-${i}`,
          price: 100,
          createdAt,
          isActive: i !== 0,
          categories: { create: { categoryId: child.id } },
        },
      });
      if (i === 1) productId = product.id;
    }
  });

  afterAll(async () => {
    await prisma.product.deleteMany({ where: { slug: { startsWith: run } } });
    await prisma.category.deleteMany({ where: { id: childId } });
    await prisma.category.deleteMany({ where: { id: parentId } });
    await prisma.user.deleteMany({ where: { id: admin.id } });
    await DatabaseClient.disconnect();
  });

  it.each(["createdAt", "newest", "popular", "rating", "price_asc", "price_desc"])(
    "lists every product once across pages, sorted by %s",
    async (sortBy) => {
      const ids: string[] = [];
      for (const page of [1, 2]) {
        cache.clear();
        const res = await request(app)
          .get(`${API}/products`)
          .query({ categoryId: parentId, sortBy, page, limit: 24 });
        expect(res.status).toBe(200);
        ids.push(...res.body.data.products.map((product: { id: string }) => product.id));
      }
      expect(ids).toHaveLength(COUNT - 1);
      expect(new Set(ids).size).toBe(COUNT - 1);
    },
  );

  it("counts only visible products for shoppers", async () => {
    const res = await request(app).get(`${API}/categories/tree-view`);
    const top = res.body.data.categories.find((entry: { id: string }) => entry.id === parentId);
    expect(top.children[0]._count.productCategories).toBe(COUNT - 1);
    expect(top._count.productCategories).toBe(0);
  });

  it("refuses a new address for a category, and accepts the same one or a new name", async () => {
    const put = (body: object) =>
      request(app)
        .put(`${API}/categories/${childId}`)
        .set("Authorization", admin.bearer)
        .send(body);
    const refused = await put({ slug: `${run}-moved` });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/cannot be changed/);
    const renamed = await put({ slug: `${run}-sub`, name: `${run} renamed` });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.slug).toBe(`${run}-sub`);
  });

  it("refuses a new address for a product, and accepts the same one or a new name", async () => {
    const put = (body: object) =>
      request(app)
        .put(`${API}/products/${productId}`)
        .set("Authorization", admin.bearer)
        .send(body);
    expect((await put({ slug: `${run}-moved` })).status).toBe(400);
    expect((await put({ slug: `${run}-item-1`, name: `${run} new name` })).status).toBe(200);
    const row = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(row).toMatchObject({ slug: `${run}-item-1`, name: `${run} new name` });
  });

  it("keeps the storefront's new page names from campaigns", () => {
    expect(RESERVED_SLUGS).toEqual(expect.arrayContaining(["category", "brand"]));
  });
});
