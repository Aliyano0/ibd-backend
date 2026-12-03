/**
 * Inactive (hidden / soft-deleted) products, variants and categories are admin-only (spec 045 §7.2).
 * The services hide them by default; only a caller that passes `includeInactive` (the controller does,
 * for an admin token) sees them. The database is stubbed and records the queries it receives.
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";

type Query = { where?: unknown };

const db = {
  product: {
    findUnique: jest.fn<(a: Query) => Promise<unknown>>(),
    findMany: jest.fn(async () => []),
    groupBy: jest.fn(async () => []),
  },
  productVariant: {
    findUnique: jest.fn<(a: Query) => Promise<unknown>>(),
    findMany: jest.fn<(a: Query) => Promise<unknown>>(async () => []),
  },
  productImage: { findMany: jest.fn(async () => []) },
  productSpecification: { findMany: jest.fn(async () => []) },
  category: {
    findUnique: jest.fn<(a: Query) => Promise<unknown>>(),
    findMany: jest.fn<(a: Query) => Promise<unknown>>(async () => []),
    count: jest.fn(async () => 0),
  },
};
// Anything else the service touches (best-seller badges etc.) returns an empty result.
const prisma = new Proxy<Record<string, object>>(db, {
  get: (t, k: string) => t[k] ?? new Proxy({}, { get: () => async () => [] }),
});
jest.unstable_mockModule("@config/database.js", () => ({ prisma }));

const svc = await import("@services/product.service.js");

const product = (isActive: boolean) => ({
  id: "p1",
  isActive,
  name: "P",
  variants: [],
  categories: [],
  images: [],
  specifications: [],
  _count: { reviews: 0 },
  badges: [],
});
const category = (isActive: boolean, children: unknown[] = []) => ({
  id: "c1",
  isActive,
  name: "C",
  slug: "c",
  children,
  parent: null,
  _count: {},
});

beforeEach(() => {
  Object.values(db).forEach((model) => Object.values(model).forEach((fn) => fn.mockClear()));
});

describe("products", () => {
  it('a hidden product is "not found" for a visitor, visible to an admin', async () => {
    db.product.findUnique.mockResolvedValue(product(false));
    await expect(svc.getProductById("p1")).rejects.toThrow("Product not found");
    await expect(svc.getProductById("p1", true)).resolves.toMatchObject({ id: "p1" });
  });

  it("an active product is visible to everyone", async () => {
    db.product.findUnique.mockResolvedValue(product(true));
    await expect(svc.getProductById("p1")).resolves.toMatchObject({ id: "p1" });
  });

  it.each([
    ["variants", (inc?: boolean) => svc.getVariantsByProduct("p1", undefined, inc)],
    ["images", (inc?: boolean) => svc.getProductImages("p1", inc)],
    ["specifications", (inc?: boolean) => svc.getSpecifications("p1", inc)],
  ])(
    '%s of a hidden product are "not found" for a visitor, available to an admin',
    async (_n, call) => {
      db.product.findUnique.mockResolvedValue(product(false));
      await expect(call(undefined)).rejects.toThrow("Product not found");
      await expect(call(true)).resolves.toBeDefined();
    },
  );
});

describe("variants", () => {
  it("a visitor only ever gets active variants, even when asking for isActive=false", async () => {
    db.product.findUnique.mockResolvedValue(product(true));
    await svc.getVariantsByProduct("p1", false);
    expect(db.productVariant.findMany.mock.calls[0][0].where).toEqual({
      productId: "p1",
      isActive: true,
    });
  });

  it("an admin gets every variant, or the filter they asked for", async () => {
    db.product.findUnique.mockResolvedValue(product(true));
    await svc.getVariantsByProduct("p1", undefined, true);
    expect(db.productVariant.findMany.mock.calls[0][0].where).toEqual({ productId: "p1" });
    await svc.getVariantsByProduct("p1", false, true);
    expect(db.productVariant.findMany.mock.calls[1][0].where).toEqual({
      productId: "p1",
      isActive: false,
    });
  });

  it("images of an inactive variant, or of a variant of a hidden product, are hidden from visitors", async () => {
    db.productVariant.findUnique.mockResolvedValue({
      id: "v1",
      isActive: false,
      product: { isActive: true },
    });
    await expect(svc.getVariantImages("v1")).rejects.toThrow("Variant not found");
    await expect(svc.getVariantImages("v1", true)).resolves.toBeDefined();

    db.productVariant.findUnique.mockResolvedValue({
      id: "v1",
      isActive: true,
      product: { isActive: false },
    });
    await expect(svc.getVariantImages("v1")).rejects.toThrow("Variant not found");
  });
});

describe("categories", () => {
  it("a visitor can never list inactive categories, whatever isActive says", async () => {
    await svc.getCategories({ page: "1", limit: "10", isActive: "false" });
    expect(db.category.findMany.mock.calls[0][0].where).toEqual({ isActive: true });
  });

  it("an admin may filter by isActive or list everything", async () => {
    await svc.getCategories({ page: "1", limit: "10", isActive: "false" }, true);
    expect(db.category.findMany.mock.calls[0][0].where).toEqual({ isActive: false });
    await svc.getCategories({ page: "1", limit: "10" }, true);
    expect(db.category.findMany.mock.calls[1][0].where).toEqual({});
  });

  it.each([
    ["by id", (inc?: boolean) => svc.getCategoryById("c1", inc)],
    ["by slug", (inc?: boolean) => svc.getCategoryBySlug("c", inc)],
  ])('a hidden category %s is "not found" for a visitor, visible to an admin', async (_n, call) => {
    db.category.findUnique.mockResolvedValue(category(false));
    await expect(call(undefined)).rejects.toThrow("Category not found");
    await expect(call(true)).resolves.toMatchObject({ id: "c1" });
  });

  it("a visitor does not get hidden sub-categories of a visible category", async () => {
    db.category.findUnique.mockResolvedValue(category(true));
    await svc.getCategoryById("c1");
    expect(db.category.findUnique.mock.calls[0][0].include.children.where).toEqual({
      isActive: true,
    });
    await svc.getCategoryById("c1", true);
    expect(db.category.findUnique.mock.calls[1][0].include.children.where).toEqual({});
  });

  it('products of a hidden category are "not found" for a visitor', async () => {
    db.category.findUnique.mockResolvedValue({ ...category(false), children: [] });
    await expect(svc.getProductsByCategory("c1")).rejects.toThrow("Category not found");
    await expect(svc.getProductsByCategorySlug("c")).rejects.toThrow("Category not found");
  });
});
