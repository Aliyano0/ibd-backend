import { prisma } from "@config/database.js";
import logger from "@utils/logger.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import {
  FEATURES,
  FEATURE_LIST,
  isFeatureId,
  type FeatureDefinition,
  type FeatureId,
} from "@config/features.js";

/**
 * Shop-wide on/off switches and numbers (spec 047), stored in `store_settings`.
 *
 * One query loads every row; the result is cached for a few seconds so the checkout path never
 * adds a database round-trip per request. A change made in the admin screen clears the cache of the
 * instance that handled it at once, and other instances catch up within `CACHE_TTL_MS`.
 */
const CACHE_TTL_MS = 15_000;

let cache: { at: number; values: Map<string, string> } | null = null;

export const clearStoreSettingsCache = (): void => {
  cache = null;
};

const loadValues = async (): Promise<Map<string, string>> => {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.values;
  const rows = await prisma.storeSetting.findMany({ select: { key: true, value: true } });
  const values = new Map(rows.map((r) => [r.key, r.value]));
  cache = { at: Date.now(), values };
  return values;
};

export const isFeatureEnabled = async (id: FeatureId): Promise<boolean> => {
  const def = FEATURES[id];
  const stored = (await loadValues()).get(def.key);
  return stored === undefined ? def.defaultEnabled : stored === "true";
};

const readNumber = (values: Map<string, string>, def: FeatureDefinition): number | null => {
  if (!def.setting) return null;
  const n = Number(values.get(def.setting.key));
  return Number.isFinite(n) && values.has(def.setting.key) ? n : def.setting.defaultValue;
};

/** The gift-wrap fee per product line, in rupees. */
export const getGiftWrapFee = async (): Promise<number> =>
  readNumber(await loadValues(), FEATURES.giftWrap) ?? 200;

/** Spec 056 §4 — days between delivery and the review email (1–30, default 3). */
export const getReviewInviteWaitDays = async (): Promise<number> =>
  readNumber(await loadValues(), FEATURES.reviewInvites) ?? 3;

/** Public view: only what the storefront needs to decide what to show. */
export const getPublicStoreSettings = async () => {
  const values = await loadValues();
  return {
    features: Object.fromEntries(
      FEATURE_LIST.map((f) => {
        const stored = values.get(f.key);
        return [f.id, stored === undefined ? f.defaultEnabled : stored === "true"];
      }),
    ) as Record<FeatureId, boolean>,
    giftWrapFee: readNumber(values, FEATURES.giftWrap) ?? 200,
  };
};

/** Admin view: every feature with its description, state and number setting. */
export const listFeaturesForAdmin = async () => {
  const values = await loadValues();
  return FEATURE_LIST.map((f) => {
    const stored = values.get(f.key);
    return {
      id: f.id,
      label: f.label,
      description: f.description,
      enabled: stored === undefined ? f.defaultEnabled : stored === "true",
      setting: f.setting
        ? {
            label: f.setting.label,
            unit: f.setting.unit,
            value: readNumber(values, f) as number,
            min: f.setting.min,
            max: f.setting.max,
          }
        : null,
    };
  });
};

export const updateFeature = async (
  id: string,
  change: { enabled?: boolean | undefined; settingValue?: number | undefined },
  actorUserId: string,
) => {
  if (!isFeatureId(id)) throw new NotFoundError("Unknown feature");
  const def: FeatureDefinition = FEATURES[id];

  const writes: Array<{ key: string; value: string }> = [];
  if (change.enabled !== undefined) writes.push({ key: def.key, value: String(change.enabled) });
  if (change.settingValue !== undefined) {
    if (!def.setting) throw new BadRequestError("This feature has no adjustable value");
    const { min, max, label } = def.setting;
    if (
      !Number.isFinite(change.settingValue) ||
      change.settingValue < min ||
      change.settingValue > max
    ) {
      throw new BadRequestError(`${label} must be between ${min} and ${max}`);
    }
    writes.push({ key: def.setting.key, value: String(Math.round(change.settingValue)) });
  }
  if (writes.length === 0) throw new BadRequestError("Nothing to change");

  // The shop delivers everywhere, so prices by region may not start while a region has no method (spec 063 §3.4).
  if (id === "regionalDelivery" && change.enabled === true) {
    const { assertEveryRegionCovered } = await import("@services/delivery-pricing.js");
    assertEveryRegionCovered(
      await prisma.shippingMethod.findMany({ include: { rates: true } }),
      "Add one in Shipping before turning this on.",
    );
  }

  await prisma.$transaction(
    writes.map((w) =>
      prisma.storeSetting.upsert({ where: { key: w.key }, create: w, update: { value: w.value } }),
    ),
  );
  clearStoreSettingsCache();
  // Switching a deal type on or off moves prices on every page (spec 057 §3).
  if (["timedSales", "kits", "quantityDeals", "spendAndSave"].includes(id)) {
    const { afterDealChange } = await import("@services/deal-change.service.js");
    await afterDealChange(`feature ${id}`);
  }
  logger.info("[StoreSettings] Feature setting changed", {
    feature: id,
    actorUserId,
    changes: writes,
  });

  return (await listFeaturesForAdmin()).find((f) => f.id === id)!;
};
