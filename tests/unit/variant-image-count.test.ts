/**
 * Variant photo count (spec 050 Phase 2).
 *
 * The storefront asks for a variant's images only when it has some, so `GET /products/:id/variants`
 * now says how many each variant has (`imageCount`). It comes from a `_count` in the same query, not
 * a query per variant. The database is stubbed.
 */

import { jest, describe, it, expect } from "@jest/globals";

type Query = { include?: unknown };
const findMany = jest.fn<(a: Query) => Promise<unknown>>(async () => [
  { id: "v1", productId: "p1", attributes: '{"color":"red"}', _count: { images: 2 } },
  { id: "v2", productId: "p1", attributes: { color: "blue" }, _count: { images: 0 } },
]);
const db = {
  product: { findUnique: jest.fn(async () => ({ id: "p1", isActive: true, price: 100 })) },
  productVariant: { findMany: (a: Query) => findMany(a) },
};
jest.unstable_mockModule("@config/database.js", () => ({ prisma: db }));
// Sale pricing is not what this file is about (its own test is in campaign-sale-api.db.test.ts, "O-var"):
// pass the rows through.
jest.unstable_mockModule("@services/product-sale-pricing.js", () => ({
  withSalePricingList: async (rows: unknown) => rows,
  withSalePricingDetail: async (product: unknown) => product,
}));

const svc = await import("@services/product.service.js");

describe("getVariantsByProduct", () => {
  it("returns each variant's photo count as imageCount, without the raw _count", async () => {
    const variants = await svc.getVariantsByProduct("p1");
    expect(variants.map((v) => v.imageCount)).toEqual([2, 0]);
    expect(variants.every((v) => !("_count" in v))).toBe(true);
    expect(variants[0].attributes).toEqual({ color: "red" }); // JSON string still parsed
  });

  it("counts images in the same query", async () => {
    findMany.mockClear();
    await svc.getVariantsByProduct("p1");
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].include).toEqual({ _count: { select: { images: true } } });
  });
});
