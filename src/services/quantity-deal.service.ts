/**
 * Quantity-deal service (spec 057 §4, §5.2, §8): "buy more, save more".
 *
 * Admin API: create, edit, switch, archive, copy, preview. The pricing itself is in `basket-pricing.ts`.
 * A used deal is archived, never deleted.
 */
import { prisma } from "@config/database.js";
import { NotFoundError } from "@utils/errors.js";
import {
  applyDiscountToPrice,
  expandCategoryTargets,
  getLiveSales,
  saleAppliesToProduct,
  priceItem,
  type LiveSale,
} from "@services/pricing.service.js";
import { findAffectedProducts, countAffectedProducts } from "@services/sale.service.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import { getLiveQuantityDeals, parseTargets, parseTiers } from "@services/live-deals.service.js";
import { assertEndAfterStart, assertInsideCampaign } from "@services/deal-campaign.js";
import { afterBasketDealChange } from "@services/deal-change.service.js";
import type { QuantityTier, QuantityScope } from "@services/basket-pricing.js";
import type { Prisma } from "@prisma/client";

type Targets = LiveSale["targets"];

/** An edit: any field may be left out or `undefined` (strict optional properties). */
type Patch<T> = { [K in keyof T]?: T[K] | undefined };

export interface AdminQuantityDeal {
  id: string;
  name: string;
  scope: QuantityScope;
  targets: Targets;
  tiers: QuantityTier[];
  startsAt: Date;
  endsAt: Date | null;
  isActive: boolean;
  campaignId: string | null;
  archivedAt: Date | null;
  affectedProductCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface QuantityDealInput {
  name: string;
  scope: QuantityScope;
  targets: Targets;
  tiers: QuantityTier[];
  startsAt: Date;
  endsAt?: Date | null | undefined;
  isActive?: boolean | undefined;
  campaignId?: string | null | undefined;
}

const select = {
  id: true,
  name: true,
  scope: true,
  targets: true,
  tiers: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
  campaignId: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.QuantityDealSelect;

type Row = Prisma.QuantityDealGetPayload<{ select: typeof select }>;

const sortTiers = (tiers: QuantityTier[]): QuantityTier[] =>
  [...tiers].sort((a, b) => a.minQuantity - b.minQuantity);

const toAdmin = async (row: Row): Promise<AdminQuantityDeal> => {
  const targets = parseTargets(row.targets);
  return {
    id: row.id,
    name: row.name,
    scope: row.scope as QuantityScope,
    targets,
    tiers: parseTiers(row.tiers) ?? [],
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    isActive: row.isActive,
    campaignId: row.campaignId ?? null,
    archivedAt: row.archivedAt,
    affectedProductCount: await countAffectedProducts(targets),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
};

export const listQuantityDealsForAdmin = async (): Promise<AdminQuantityDeal[]> => {
  const rows = await prisma.quantityDeal.findMany({
    select,
    orderBy: [{ startsAt: "desc" }, { name: "asc" }],
  });
  return Promise.all(rows.map(toAdmin));
};

export const getQuantityDealForAdmin = async (id: string): Promise<AdminQuantityDeal> => {
  const row = await prisma.quantityDeal.findUnique({ where: { id }, select });
  if (!row) throw new NotFoundError("Quantity deal not found");
  return toAdmin(row);
};

export const createQuantityDeal = async (data: QuantityDealInput): Promise<AdminQuantityDeal> => {
  assertEndAfterStart(data.startsAt, data.endsAt);
  await assertInsideCampaign(data.campaignId, data.startsAt, data.endsAt, "quantity deal");

  const row = await prisma.quantityDeal.create({
    data: {
      name: data.name.trim(),
      scope: data.scope,
      targets: data.targets,
      tiers: sortTiers(data.tiers) as unknown as Prisma.InputJsonValue,
      startsAt: data.startsAt,
      endsAt: data.endsAt ?? null,
      isActive: data.isActive ?? true,
      campaignId: data.campaignId ?? null,
    },
    select,
  });
  await afterBasketDealChange();
  return toAdmin(row);
};

export const updateQuantityDeal = async (
  id: string,
  data: Patch<QuantityDealInput>,
): Promise<AdminQuantityDeal> => {
  const existing = await prisma.quantityDeal.findUnique({ where: { id }, select });
  if (!existing) throw new NotFoundError("Quantity deal not found");

  const startsAt = data.startsAt ?? new Date(existing.startsAt);
  const endsAt = data.endsAt !== undefined ? data.endsAt : existing.endsAt;
  assertEndAfterStart(startsAt, endsAt);
  const campaignId = data.campaignId !== undefined ? data.campaignId : existing.campaignId;
  await assertInsideCampaign(campaignId, startsAt, endsAt, "quantity deal");

  const changes: Prisma.QuantityDealUncheckedUpdateInput = {};
  if (data.name !== undefined) changes.name = data.name.trim();
  if (data.scope !== undefined) changes.scope = data.scope;
  if (data.targets !== undefined) changes.targets = data.targets;
  if (data.tiers !== undefined)
    changes.tiers = sortTiers(data.tiers) as unknown as Prisma.InputJsonValue;
  if (data.startsAt !== undefined) changes.startsAt = data.startsAt;
  if (data.endsAt !== undefined) changes.endsAt = data.endsAt ?? null;
  if (data.isActive !== undefined) changes.isActive = data.isActive;
  if (data.campaignId !== undefined) changes.campaignId = data.campaignId ?? null;

  const row = await prisma.quantityDeal.update({ where: { id }, data: changes, select });
  await afterBasketDealChange();
  return toAdmin(row);
};

export const switchQuantityDeal = async (
  id: string,
  isActive: boolean,
): Promise<AdminQuantityDeal> => {
  const existing = await prisma.quantityDeal.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new NotFoundError("Quantity deal not found");
  const row = await prisma.quantityDeal.update({ where: { id }, data: { isActive }, select });
  await afterBasketDealChange();
  return toAdmin(row);
};

export const archiveQuantityDeal = async (id: string): Promise<void> => {
  const existing = await prisma.quantityDeal.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new NotFoundError("Quantity deal not found");
  await prisma.quantityDeal.update({
    where: { id },
    data: { isActive: false, archivedAt: new Date() },
  });
  await afterBasketDealChange();
};

export const copyQuantityDeal = async (id: string, newName: string): Promise<AdminQuantityDeal> => {
  const original = await prisma.quantityDeal.findUnique({ where: { id }, select });
  if (!original) throw new NotFoundError("Quantity deal not found");
  const row = await prisma.quantityDeal.create({
    data: {
      name: newName.trim(),
      scope: original.scope,
      targets: original.targets as Prisma.InputJsonValue,
      tiers: original.tiers as Prisma.InputJsonValue,
      startsAt: original.startsAt,
      endsAt: original.endsAt,
      isActive: false, // copies start off
      campaignId: null, // and outside any campaign
    },
    select,
  });
  await afterBasketDealChange();
  return toAdmin(row);
};

// ───────────────────────── Preview ─────────────────────────

export interface QuantityDealPreview {
  deal: { name: string; scope: QuantityScope; targets: Targets; tiers: QuantityTier[] };
  affectedProducts: Array<{
    productId: string;
    productName: string;
    regularPrice: number;
    /** The unit price at each tier, in tier order; null where the tier would take the price to zero */
    tierPrices: Array<{ minQuantity: number; unitPrice: number | null }>;
    /** A live sale already gives a price at or below the best tier, so the deal changes nothing for this product */
    saleIsLower: boolean;
  }>;
  skippedProducts: Array<{ productId: string; productName: string; reason: "zero_or_below" }>;
  overlappingDeals: Array<{ dealId: string; dealName: string }>;
  warnings: string[];
}

/**
 * What a proposed quantity deal would do (§8 preview): the products it reaches, the price at each tier, products
 * where the tiers make no sense, and other live quantity deals on the same products.
 */
export const previewQuantityDeal = async (
  data: QuantityDealInput,
): Promise<QuantityDealPreview> => {
  const tiers = sortTiers(data.tiers);
  const targets: Targets = {
    ...data.targets,
    categories: await expandCategoryTargets(data.targets.categories ?? []),
  };
  const products = (await findAffectedProducts(targets)).filter((product) =>
    saleAppliesToProduct({ targets }, product),
  );
  const liveSales = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
  const liveDeals = await getLiveQuantityDeals(new Date());

  const affectedProducts: QuantityDealPreview["affectedProducts"] = [];
  const skippedProducts: QuantityDealPreview["skippedProducts"] = [];
  const overlapping = new Map<string, string>();

  for (const product of products) {
    const tierPrices = tiers.map((tier) => ({
      minQuantity: tier.minQuantity,
      unitPrice: applyDiscountToPrice(tier.type, tier.value, product.price)?.price ?? null,
    }));
    const usable = tierPrices.filter((t) => t.unitPrice !== null) as Array<{
      minQuantity: number;
      unitPrice: number;
    }>;
    if (usable.length === 0) {
      skippedProducts.push({
        productId: product.id,
        productName: product.name,
        reason: "zero_or_below",
      });
      continue;
    }
    const bestTier = Math.min(...usable.map((t) => t.unitPrice));
    const sale = priceItem(
      product.price,
      liveSales.filter((s) => saleAppliesToProduct(s, product)),
    );
    affectedProducts.push({
      productId: product.id,
      productName: product.name,
      regularPrice: product.price,
      tierPrices,
      saleIsLower: sale.dealType !== null && sale.unitPrice <= bestTier,
    });
    for (const deal of liveDeals) {
      if (saleAppliesToProduct(deal, product)) {
        overlapping.set(deal.id, deal.name);
      }
    }
  }

  const warnings: string[] = [];
  if (!(await isFeatureEnabled("quantityDeals"))) {
    warnings.push("The Quantity deals switch is off, so no quantity deal is live yet.");
  }
  if (affectedProducts.length === 0) warnings.push("These targets reach no active products.");
  if (skippedProducts.length > 0) {
    warnings.push(
      `${skippedProducts.length} product(s) are skipped: no tier leaves a price above zero.`,
    );
  }
  const allSaleLower = affectedProducts.length > 0 && affectedProducts.every((p) => p.saleIsLower);
  if (allSaleLower)
    warnings.push("A live sale is already cheaper than every tier for all these products.");

  return {
    deal: { name: data.name, scope: data.scope, targets: data.targets, tiers },
    affectedProducts,
    skippedProducts,
    overlappingDeals: [...overlapping].map(([dealId, dealName]) => ({ dealId, dealName })),
    warnings,
  };
};
