/**
 * `GET /products/:id/stock`: the storefront asks it before adding a product without variants to the cart
 * (spec 051 §7.5). It once read a field that does not exist, so it sent no quantity and the storefront blocked
 * nothing.
 */
import { describeDb } from "../helpers/db-availability.js";
import request from "supertest";
import { createApp } from "../../src/app.ts";
import DatabaseClient from "../../src/config/database.ts";

describeDb("Product stock check", () => {
  const app = createApp();
  const runId = Date.now().toString(36);
  const ids: Record<string, string> = {};

  const check = (id: string) => request(app).get(`/api/v1/products/${id}/stock`);

  beforeAll(async () => {
    const prisma = await DatabaseClient.connect();
    const products = [
      ["stocked", 5, true],
      ["soldOut", 0, true],
      ["removed", 5, false],
    ] as const;
    for (const [key, stockQuantity, isActive] of products) {
      const product = await prisma.product.create({
        data: {
          name: `Stock check ${key} ${runId}`,
          slug: `stock-check-${key.toLowerCase()}-${runId}`,
          sku: `STOCK-CHECK-${key}-${runId}`,
          price: 100,
          stockQuantity,
          isActive,
        },
      });
      ids[key] = product.id;
    }
  });

  afterAll(async () => {
    try {
      const prisma = await DatabaseClient.connect();
      await prisma.product.deleteMany({ where: { id: { in: Object.values(ids) } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("answers with the quantity in stock", async () => {
    const response = await check(ids.stocked as string).expect(200);
    expect(response.body.data).toEqual({ available: 5, inStock: true, requiresOption: false });
  });

  it("answers zero for a sold-out product", async () => {
    const response = await check(ids.soldOut as string).expect(200);
    expect(response.body.data).toEqual({ available: 0, inStock: false, requiresOption: false });
  });

  // Spec 051 §7.6: the storefront's last check before it adds a product without a chosen option.
  it("says when an option has to be chosen first", async () => {
    const prisma = await DatabaseClient.connect();
    await prisma.productVariant.create({
      data: {
        productId: ids.soldOut as string,
        name: "Small",
        sku: `STOCK-CHECK-VARIANT-${runId}`,
        price: 100,
        stockQuantity: 3,
        attributes: "{}",
      },
    });
    const response = await check(ids.soldOut as string).expect(200);
    expect(response.body.data.requiresOption).toBe(true);
  });

  it.each(["removed", "unknown"])("answers 404 to a visitor for a %s product", async (key) => {
    await check(ids[key] ?? "does-not-exist").expect(404);
  });
});
