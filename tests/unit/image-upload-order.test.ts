/** New product pictures go after the ones already there, so a saved order survives an upload (spec 058). */
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { fakeNext, fakeRequest, fakeResponse } from "../helpers/express-fakes.js";

let highest: number | null = null;
const aggregate = jest.fn(async () => ({ _max: { displayOrder: highest } }));
const create = jest.fn(async ({ data }: { data: { displayOrder: number } }) => data);

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    product: { findUnique: async () => ({ id: "p1", isActive: true }) },
    productImage: { aggregate, create },
  },
}));

const { uploadProductImages } = await import("@controllers/product.controller.js");
const { UploadService } = await import("@services/upload.service.js");

const positions = async (): Promise<number[]> => {
  create.mockClear();
  const picture = {
    url: "https://res.cloudinary.com/demo/pen.jpg",
    publicId: "ibd/pen",
    width: 1,
    height: 1,
    format: "jpg",
  };
  jest.spyOn(UploadService, "uploadMultipleImages").mockResolvedValue([picture, picture]);
  const next = fakeNext();
  await uploadProductImages(
    fakeRequest({ params: { id: "p1" }, files: [{}, {}], body: {} }),
    fakeResponse({ status: jest.fn().mockReturnThis(), json: jest.fn() }),
    next,
  );
  expect(next).not.toHaveBeenCalled();
  return create.mock.calls.map(([args]) => args.data.displayOrder);
};

describe("order of uploaded product pictures", () => {
  afterEach(() => jest.restoreAllMocks());

  it("starts at the first place for a product without pictures", async () => {
    highest = null;
    await expect(positions()).resolves.toEqual([0, 1]);
  });

  it("continues after the last picture, also across gaps", async () => {
    highest = 4;
    await expect(positions()).resolves.toEqual([5, 6]);
    expect(aggregate).toHaveBeenLastCalledWith({
      where: { productId: "p1" },
      _max: { displayOrder: true },
    });
  });
});
