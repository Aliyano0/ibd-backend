/**
 * Spec 054 §4.3 (decision 6) — `GET /products/:productId/variants` is staff-readable so a
 * moderator can pick inactive variants while filling a manual order. Visitors still see active
 * variants only. This pins the controller's `isStaffRequest` wiring, not the query itself.
 */
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import type { NextFunction, Request, Response } from "express";

const getVariantsByProduct = jest.fn(async (..._args: unknown[]) => []);
jest.unstable_mockModule("@services/product.service.js", () => ({
  getVariantsByProduct: (...args: unknown[]) => getVariantsByProduct(...args),
}));
jest.unstable_mockModule("@services/product.service.optimized.js", () => ({
  getProductsOptimized: async () => ({ products: [], pagination: {} }),
  getProductBySlugOptimized: async () => null,
}));

const { getVariantsByProduct: controller } = await import("@controllers/product.controller.js");

const run = async (user?: { role: string }, query: Record<string, string> = {}) => {
  const req = { params: { productId: "prod_1" }, query, user } as unknown as Request;
  const res: Record<string, unknown> = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn() as unknown as NextFunction;

  await controller(req, res as unknown as Response, next);
  expect(next).not.toHaveBeenCalled();
  return getVariantsByProduct.mock.calls.at(-1)!;
};

describe("GET /products/:productId/variants staff visibility", () => {
  beforeEach(() => getVariantsByProduct.mockClear());

  it("shows a visitor active variants only", async () => {
    expect(await run()).toEqual(["prod_1", undefined, false]);
  });

  it("does not treat a signed-in customer as staff", async () => {
    expect(await run({ role: "USER" })).toEqual(["prod_1", undefined, false]);
  });

  it("lets a moderator see inactive variants", async () => {
    expect(await run({ role: "MODERATOR" })).toEqual(["prod_1", undefined, true]);
  });

  it("lets an admin see inactive variants", async () => {
    expect(await run({ role: "ADMIN" })).toEqual(["prod_1", undefined, true]);
  });

  it("still honours ?isActive for staff", async () => {
    expect(await run({ role: "MODERATOR" }, { isActive: "false" })).toEqual([
      "prod_1",
      false,
      true,
    ]);
  });
});
