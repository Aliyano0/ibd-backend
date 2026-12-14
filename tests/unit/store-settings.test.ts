/**
 * Feature switches stored in the database (spec 047).
 *  · every feature is OFF until the owner switches it on (a deploy never shows something new by itself);
 *  · the stored "true"/"false" decides; the fee falls back to Rs. 200 until set;
 *  · changes are validated (range, unknown feature, nothing to change) and clear the cache at once;
 *  · the public view only carries what the storefront needs.
 * The database is stubbed.
 */
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

let rows: Array<{ key: string; value: string }> = [];
const findMany = jest.fn(async () => rows);
const upsert = jest.fn(
  (args: { where: { key: string }; create: { key: string; value: string } }) => {
    const i = rows.findIndex((r) => r.key === args.where.key);
    if (i >= 0) rows[i] = args.create;
    else rows.push(args.create);
    return Promise.resolve(args.create);
  },
);
const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    storeSetting: {
      findMany: () => findMany(),
      upsert: (a: Parameters<typeof upsert>[0]) => upsert(a),
    },
    $transaction: (ops: Array<Promise<unknown>>) => Promise.all(ops),
  },
}));
jest.unstable_mockModule("@utils/logger.js", () => ({ default: log }));

const svc = await import("@services/store-settings.service.js");
const { assertGiftWrapAllowed, isWrapStillAllowed, feeForLine } =
  await import("@services/gift-wrap.service.js");
const { cleanGiftMessage, GIFT_MESSAGE_MAX } = await import("@utils/gift-wrap.js");

describe("feature switches", () => {
  beforeEach(() => {
    rows = [];
    findMany.mockClear();
    upsert.mockClear();
    svc.clearStoreSettingsCache();
  });

  it("are OFF until the owner switches them on, with the fee at Rs. 200", async () => {
    expect(await svc.isFeatureEnabled("giftWrap")).toBe(false);
    expect(await svc.getGiftWrapFee()).toBe(200);
    expect(await svc.getPublicStoreSettings()).toEqual({
      features: {
        giftWrap: false,
        reviewInvites: false,
        timedSales: false,
        kits: false,
        quantityDeals: false,
        spendAndSave: false,
        regionalDelivery: false,
      },
      giftWrapFee: 200,
    });
  });

  it("follow the stored value", async () => {
    rows = [
      { key: "feature.gift_wrap", value: "true" },
      { key: "gift_wrap.fee", value: "250" },
    ];
    expect(await svc.isFeatureEnabled("giftWrap")).toBe(true);
    expect(await svc.getGiftWrapFee()).toBe(250);
  });

  it("turning a feature on stores it and is visible at once (cache cleared)", async () => {
    expect(await svc.isFeatureEnabled("giftWrap")).toBe(false); // primes the cache
    const feature = await svc.updateFeature("giftWrap", { enabled: true }, "admin-1");
    expect(feature.enabled).toBe(true);
    expect(await svc.isFeatureEnabled("giftWrap")).toBe(true);
    expect(log.info).toHaveBeenCalledWith(
      "[StoreSettings] Feature setting changed",
      expect.objectContaining({ feature: "giftWrap", actorUserId: "admin-1" }),
    );
  });

  it("caches reads briefly: one query for many checks", async () => {
    await svc.isFeatureEnabled("giftWrap");
    await svc.getGiftWrapFee();
    await svc.getPublicStoreSettings();
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("validates changes", async () => {
    await expect(svc.updateFeature("nope", { enabled: true }, "a")).rejects.toThrow(
      "Unknown feature",
    );
    await expect(svc.updateFeature("giftWrap", {}, "a")).rejects.toThrow("Nothing to change");
    await expect(svc.updateFeature("giftWrap", { settingValue: -1 }, "a")).rejects.toThrow(
      "between 0 and 5000",
    );
    await expect(svc.updateFeature("giftWrap", { settingValue: 5001 }, "a")).rejects.toThrow(
      "between 0 and 5000",
    );
    await expect(svc.updateFeature("giftWrap", { settingValue: Number.NaN }, "a")).rejects.toThrow(
      "between",
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it("lists features for the admin screen with their number setting", async () => {
    const [f] = await svc.listFeaturesForAdmin();
    expect(f).toMatchObject({
      id: "giftWrap",
      label: "Gift wrap",
      enabled: false,
      setting: { value: 200, unit: "Rs.", min: 0, max: 5000 },
    });

    const review = (await svc.listFeaturesForAdmin()).find((item) => item.id === "reviewInvites");
    expect(review).toMatchObject({
      enabled: false,
      setting: { value: 3, unit: "days", min: 1, max: 30 },
    });
    expect(await svc.getReviewInviteWaitDays()).toBe(3);
  });
});

describe("gift wrap rules", () => {
  const on = { enabled: true, fee: 200 };
  const off = { enabled: false, fee: 0 };

  it("an explicit request needs the feature on AND a product that allows it", () => {
    expect(() => assertGiftWrapAllowed(off, { name: "A", giftWrapAvailable: true })).toThrow(
      "not available right now",
    );
    expect(() => assertGiftWrapAllowed(on, { name: "A4 Ream", giftWrapAvailable: false })).toThrow(
      'not available for "A4 Ream"',
    );
    expect(() => assertGiftWrapAllowed(on, { name: "A", giftWrapAvailable: true })).not.toThrow();
  });

  it("a choice stored in an old cart is quietly dropped when it is no longer allowed", () => {
    expect(isWrapStillAllowed(on, { name: "A", giftWrapAvailable: true }, true)).toBe(true);
    expect(isWrapStillAllowed(off, { name: "A", giftWrapAvailable: true }, true)).toBe(false);
    expect(isWrapStillAllowed(on, { name: "A", giftWrapAvailable: false }, true)).toBe(false);
    expect(isWrapStillAllowed(on, { name: "A", giftWrapAvailable: true }, false)).toBe(false);
  });

  it("the fee is one per line", () => {
    expect(feeForLine(on, true)).toBe(200);
    expect(feeForLine(on, false)).toBe(0);
  });
});

describe("cleanGiftMessage", () => {
  it("collapses whitespace and control characters, caps the length, and empties to null", () => {
    expect(cleanGiftMessage("  Happy\n\tbirthday   Sara! ")).toBe("Happy birthday Sara!");
    expect(cleanGiftMessage("a\u0000b")).toBe("a b");
    expect(cleanGiftMessage("   ")).toBeNull();
    expect(cleanGiftMessage(null)).toBeNull();
    expect(cleanGiftMessage("x".repeat(500))).toHaveLength(GIFT_MESSAGE_MAX);
  });
  it("keeps Urdu and emoji, and leaves markup as plain text (escaped when rendered)", () => {
    expect(cleanGiftMessage("سالگرہ مبارک 🎉")).toBe("سالگرہ مبارک 🎉");
    expect(cleanGiftMessage("<b>hi</b>")).toBe("<b>hi</b>");
  });
});
