/**
 * Spec 057 §7.3 — the API's signed call that clears the storefront's catalogue cache.
 * The recipe is shared with the storefront (ibd-frontend/lib/revalidate-signing.ts): change both together.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from "@jest/globals";
import { createHmac } from "node:crypto";
import {
  REVALIDATE_PATH,
  REVALIDATE_SIGNATURE_HEADER,
  REVALIDATE_TIMESTAMP_HEADER,
  notifyStorefrontCatalogChanged,
  signRevalidate,
} from "@utils/storefront-revalidate.js";

const SECRET = "s".repeat(40);
const env = (extra: Record<string, string | undefined> = {}) =>
  ({
    STOREFRONT_REVALIDATE_URL: "https://shop.example.test/",
    STOREFRONT_REVALIDATE_SECRET: SECRET,
    ...extra,
  }) as NodeJS.ProcessEnv;

describe("storefront revalidation call", () => {
  const realFetch = globalThis.fetch;
  let fetchMock: jest.Mock<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.fn(async () => new Response("{}", { status: 200 })) as jest.Mock<typeof fetch>;
    globalThis.fetch = fetchMock;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("signs timestamp, method and path with the secret", () => {
    expect(signRevalidate(SECRET, "1700000000000")).toBe(
      createHmac("sha256", SECRET).update(`1700000000000.POST.${REVALIDATE_PATH}`).digest("hex"),
    );
    // The same value is pinned in ibd-frontend/tests/unit/revalidate-route.test.ts. Change both or neither.
    expect(signRevalidate(SECRET, "1700000000000")).toBe(
      "89237cbebf1ae94acc1bc36d829ffbabae6df53d60e27501a3f37b4add7adda6",
    );
    expect(signRevalidate(SECRET, "1")).not.toBe(signRevalidate(SECRET, "2"));
    expect(signRevalidate(SECRET, "1")).not.toBe(signRevalidate("t".repeat(40), "1"));
  });

  it("posts to the storefront with a fresh timestamp and a matching signature", async () => {
    expect(await notifyStorefrontCatalogChanged(env(), () => 1_700_000_000_000)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://shop.example.test${REVALIDATE_PATH}`); // trailing slash tolerated
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers[REVALIDATE_TIMESTAMP_HEADER]).toBe("1700000000000");
    expect(headers[REVALIDATE_SIGNATURE_HEADER]).toBe(signRevalidate(SECRET, "1700000000000"));
  });

  it("does nothing when the address or secret is missing", async () => {
    expect(await notifyStorefrontCatalogChanged(env({ STOREFRONT_REVALIDATE_URL: "" }))).toBe(
      false,
    );
    expect(
      await notifyStorefrontCatalogChanged(env({ STOREFRONT_REVALIDATE_SECRET: undefined })),
    ).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a short secret rather than sign with it", async () => {
    expect(
      await notifyStorefrontCatalogChanged(env({ STOREFRONT_REVALIDATE_SECRET: "short" })),
    ).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a refusal or a network failure as false, never throws", async () => {
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 401 }));
    expect(await notifyStorefrontCatalogChanged(env())).toBe(false);
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await notifyStorefrontCatalogChanged(env())).toBe(false);
  });
});
