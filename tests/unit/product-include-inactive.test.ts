/**
 * `includeInactive` on GET /products (spec 045 §7).
 *
 * `includeInactive=true` lists soft-deleted products. It used to be honoured for any caller, so a
 * visitor could browse products the shop had deleted. Only an authenticated admin may use it now;
 * for everyone else the parameter is ignored (not rejected — old bookmarked URLs keep working).
 */

import { fakeNext, fakeRequest, fakeResponse } from "../helpers/express-fakes.js";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const getProductsOptimized = jest.fn(async (_query: Record<string, unknown>) => ({
  products: [],
  pagination: {},
}));
jest.unstable_mockModule("@services/product.service.optimized.js", () => ({
  getProductsOptimized: (q: Record<string, unknown>) => getProductsOptimized(q),
  getProductBySlugOptimized: async () => null,
}));
// The controller namespace-imports the main product service; nothing in it is used by getProducts.
jest.unstable_mockModule("@services/product.service.js", () => ({}));

const { getProducts } = await import("@controllers/product.controller.js");

const run = async (query: Record<string, string>, user?: { role: string }) => {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  const next = fakeNext();
  await getProducts(fakeRequest({ query, user }), fakeResponse(res), next);
  expect(next).not.toHaveBeenCalled();
  return getProductsOptimized.mock.calls.at(-1)![0];
};

describe("GET /products includeInactive", () => {
  beforeEach(() => getProductsOptimized.mockClear());

  it("is ignored for a visitor", async () => {
    const q = await run({ page: "1", includeInactive: "true" });
    expect(q).not.toHaveProperty("includeInactive");
    expect(q.page).toBe("1"); // everything else is untouched
  });

  it("is ignored for a signed-in customer", async () => {
    expect(await run({ includeInactive: "true" }, { role: "USER" })).not.toHaveProperty(
      "includeInactive",
    );
  });

  it("is honoured for an admin", async () => {
    expect((await run({ includeInactive: "true" }, { role: "ADMIN" })).includeInactive).toBe(
      "true",
    );
  });

  it("does not mutate the request query", async () => {
    const req = { query: { includeInactive: "true" } };
    const res = fakeResponse({ status: () => ({ json: () => 0 }), json: () => 0 });
    await getProducts(fakeRequest(req), res, fakeNext());
    expect(req.query.includeInactive).toBe("true");
  });
});
