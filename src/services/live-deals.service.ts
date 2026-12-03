/**
 * Live quantity and spend-and-save deals (spec 057 §3).
 *
 * A deal is live when its type's switch is on, the deal is on and not archived, now is inside its window
 * (start included, end not) and, if it belongs to a campaign, the campaign is on and now is inside the
 * campaign's window.
 */
import { prisma } from "@config/database.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import { expandWith, loadCategoryChildren } from "@services/pricing.service.js";
import type {
  LiveQuantityDeal,
  LiveSpendDeal,
  QuantityTier,
  QuantityScope,
} from "@services/basket-pricing.js";
import logger from "@utils/logger.js";

type Targets = LiveQuantityDeal["targets"];

interface CampaignWindow {
  isActive: boolean;
  startsAt: Date;
  endsAt: Date | null;
}

/** Window rules shared by every deal type (§3). Start is included, end is not. */
export const isInsideWindow = (now: Date, startsAt: Date, endsAt: Date | null): boolean =>
  now >= startsAt && (!endsAt || now < endsAt);

export const isCampaignLive = (now: Date, campaign: CampaignWindow | null): boolean =>
  campaign === null ||
  (campaign.isActive &&
    isInsideWindow(
      now,
      new Date(campaign.startsAt),
      campaign.endsAt ? new Date(campaign.endsAt) : null,
    ));

/** Reads a targets JSON column into lists of ids. Anything else is dropped. */
export const parseTargets = (value: unknown): Targets => {
  const targets: Targets = {};
  if (!value || typeof value !== "object") return targets;
  const raw = value as Record<string, unknown>;
  const ids = (list: unknown): string[] | undefined =>
    Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : undefined;
  const products = ids(raw.products);
  const categories = ids(raw.categories);
  const brands = ids(raw.brands);
  if (products) targets.products = products;
  if (categories) targets.categories = categories;
  if (brands) targets.brands = brands;
  return targets;
};

/** Reads a tiers JSON column. Returns null when it is not a usable list, so the deal is skipped, not mispriced. */
export const parseTiers = (value: unknown): QuantityTier[] | null => {
  if (!Array.isArray(value) || value.length === 0) return null;
  const tiers: QuantityTier[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const raw = item as Record<string, unknown>;
    const min = Number(raw.minQuantity);
    const amount = Number(raw.value);
    if (!Number.isInteger(min) || min < 2 || !Number.isFinite(amount)) return null;
    if (raw.type !== "PERCENTAGE" && raw.type !== "FIXED_AMOUNT") return null;
    tiers.push({ minQuantity: min, type: raw.type, value: amount });
  }
  return tiers.sort((a, b) => a.minQuantity - b.minQuantity);
};

export const getLiveQuantityDeals = async (now: Date = new Date()): Promise<LiveQuantityDeal[]> => {
  if (!(await isFeatureEnabled("quantityDeals"))) return [];

  const rows = await prisma.quantityDeal.findMany({
    where: { isActive: true, archivedAt: null, startsAt: { lte: now } },
    include: { campaign: { select: { isActive: true, startsAt: true, endsAt: true } } },
  });

  const deals: LiveQuantityDeal[] = [];
  let children: Map<string, string[]> | null = null;

  for (const row of rows) {
    const endsAt = row.endsAt ? new Date(row.endsAt) : null;
    if (!isInsideWindow(now, new Date(row.startsAt), endsAt)) continue;
    if (!isCampaignLive(now, row.campaign)) continue;

    const tiers = parseTiers(row.tiers);
    if (!tiers) {
      logger.warn("[Pricing] Malformed quantity-deal tiers, skipping deal", { dealId: row.id });
      continue;
    }

    const targets = parseTargets(row.targets);
    if (targets.categories && targets.categories.length > 0) {
      children ??= await loadCategoryChildren();
      targets.categories = expandWith(children, targets.categories);
    }

    deals.push({
      id: row.id,
      name: row.name,
      scope: row.scope as QuantityScope,
      targets,
      tiers,
      startsAt: new Date(row.startsAt),
      endsAt,
      campaignId: row.campaignId ?? null,
    });
  }
  return deals;
};

export const getLiveSpendDeals = async (now: Date = new Date()): Promise<LiveSpendDeal[]> => {
  if (!(await isFeatureEnabled("spendAndSave"))) return [];

  const rows = await prisma.spendDeal.findMany({
    where: { isActive: true, archivedAt: null, startsAt: { lte: now } },
    include: { campaign: { select: { isActive: true, startsAt: true, endsAt: true } } },
  });

  const deals: LiveSpendDeal[] = [];
  for (const row of rows) {
    const endsAt = row.endsAt ? new Date(row.endsAt) : null;
    if (!isInsideWindow(now, new Date(row.startsAt), endsAt)) continue;
    if (!isCampaignLive(now, row.campaign)) continue;
    deals.push({
      id: row.id,
      name: row.name,
      minimum: Number(row.minimum),
      discountType: row.discountType,
      value: Number(row.value),
      maximum: row.maximum === null ? null : Number(row.maximum),
      startsAt: new Date(row.startsAt),
      endsAt,
      campaignId: row.campaignId ?? null,
    });
  }
  return deals;
};
