import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { cloudinary } from "../../src/config/cloudinary.js";
import { UploadService } from "../../src/services/upload.service.js";

/** Pins what an upload returns, so removing the unused Cloudinary AI placeholders cannot change it (spec 058). */
describe("UploadService.uploadImage result", () => {
  const stored = {
    secure_url: "https://res.cloudinary.com/demo/image/upload/v1/ibd/products/pen.jpg",
    public_id: "ibd/products/pen",
    width: 800,
    height: 600,
    format: "jpg",
  };
  const file = {
    mimetype: "image/jpeg",
    size: 4,
    buffer: Buffer.from("test"),
  } as Express.Multer.File;
  const uploaded = {
    url: stored.secure_url,
    publicId: stored.public_id,
    width: 800,
    height: 600,
    format: "jpg",
  };

  const fakeCloudinary = () =>
    jest
      .spyOn(cloudinary.uploader, "upload_stream")
      .mockImplementation(((
        _options: unknown,
        done: (error: undefined, result: typeof stored) => void,
      ) => ({ end: () => done(undefined, stored) })) as never);

  afterEach(() => jest.restoreAllMocks());

  it("adds the default alt text and moderation result", async () => {
    fakeCloudinary();
    await expect(UploadService.uploadImage(file)).resolves.toStrictEqual({
      ...uploaded,
      altText: "Product image",
      moderationPassed: true,
    });
  });

  it("returns only the stored image when the defaults are off (campaign and kit pictures)", async () => {
    fakeCloudinary();
    await expect(UploadService.uploadImage(file, "kits", false, 1200)).resolves.toStrictEqual(
      uploaded,
    );
  });
});
