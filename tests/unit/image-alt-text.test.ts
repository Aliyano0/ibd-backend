/** The alt text an admin sends with an image upload is stored (spec 058, follow-up fix). */
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { fakeNext, fakeRequest, fakeResponse } from "../helpers/express-fakes.js";

const saved: Array<{ altText?: string }> = [];
const save = jest.fn(async (data: { altText?: string }) => {
  saved.push(data);
  return { id: `image-${saved.length}`, ...data };
});

jest.unstable_mockModule("@services/product.service.js", () => ({
  addProductImage: save,
  nextProductImageOrder: async () => 0,
  addVariantImage: save,
}));
jest.unstable_mockModule("@services/product.service.optimized.js", () => ({
  getProductsOptimized: jest.fn(),
  getProductBySlugOptimized: jest.fn(),
}));

const { uploadProductImages, uploadVariantImages } =
  await import("@controllers/product.controller.js");
const { UploadService } = await import("@services/upload.service.js");

const upload = async (
  handler: typeof uploadProductImages,
  body: Record<string, unknown> | undefined,
): Promise<string | undefined> => {
  saved.length = 0;
  jest.spyOn(UploadService, "uploadMultipleImages").mockResolvedValue([
    {
      url: "https://res.cloudinary.com/demo/pen.jpg",
      publicId: "ibd/pen",
      width: 1,
      height: 1,
      format: "jpg",
      altText: "Product image",
      moderationPassed: true,
    },
  ]);
  const res = fakeResponse({ status: jest.fn().mockReturnThis(), json: jest.fn() });
  const next = fakeNext();
  await handler(
    fakeRequest({ params: { id: "p1", variantId: "v1" }, files: [{}], body }),
    res,
    next,
  );
  expect(next).not.toHaveBeenCalled();
  return saved[0]?.altText;
};

describe.each([
  ["product", uploadProductImages],
  ["variant", uploadVariantImages],
] as const)("%s image upload alt text", (_kind, handler) => {
  afterEach(() => jest.restoreAllMocks());

  it("keeps what the admin typed", async () => {
    await expect(upload(handler, { altText: "  Blue gel pen, front  " })).resolves.toBe(
      "Blue gel pen, front",
    );
  });

  it("falls back to the default without usable text", async () => {
    await expect(upload(handler, {})).resolves.toBe("Product image");
    await expect(upload(handler, { altText: "   " })).resolves.toBe("Product image");
    await expect(upload(handler, { altText: ["a", "b"] })).resolves.toBe("Product image");
    await expect(upload(handler, undefined)).resolves.toBe("Product image");
  });
});
