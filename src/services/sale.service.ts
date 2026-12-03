/**
 * Sale service (spec 057 §3, §4, §5.1, §8).
 *
 * A timed sale is a percentage or fixed-amount discount on targeted products,
 * categories and/or brands. The admin API includes a preview: affected
 * products, old and new prices, skipped items, overlaps.
 */
import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import {
  expandCategoryTargets,
  getLiveSales,
  priceItem,
  validateSaleValue,
  type LiveSale,
  type PricingContext,
} from "@services/pricing.service.js";
import { afterDealChange } from "@services/deal-change.service.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import type { Prisma } from "@prisma/client";

/** Public view of a sale. */
export interface PublicSale {
  id: string;
  name: string;
  discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  value: number;
  targets: {
    products?: string[] | undefined;
    categories?: string[] | undefined;
    brands?: string[] | undefined;
  };
  startsAt: Date;
  endsAt: Date | null;
  isActive: boolean;
}

/** Admin view of a sale. */
export interface AdminSale {
  id: string;
  name: string;
  discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  value: number;
  targets: {
    products?: string[] | undefined;
    categories?: string[] | undefined;
    brands?: string[] | undefined;
  };
  startsAt: Date;
  endsAt: Date | null;
  isActive: boolean;
  campaignId: string | null;
  archivedAt: Date | null;
  affectedProductCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Preview result: how a proposed sale would affect products. */
export interface SalePreview {
  sale: Omit<AdminSale, "affectedProductCount" | "createdAt" | "updatedAt">;
  affectedProducts: Array<{
    productId: string;
    productName: string;
    oldPrice: number;
    newPrice: number;
    savings: number;
    dealEndsAt: Date | null;
  }>;
  skippedProducts: Array<{
    productId: string;
    productName: string;
    reason: "already_lower" | "zero_or_below" | "out_of_range";
  }>;
  overlappingSales: Array<{
    saleId: string;
    saleName: string;
    productId: string;
  }>;
}

const saleSelect = {
  id: true,
  name: true,
  discountType: true,
  value: true,
  targets: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
  campaignId: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SaleSelect;

type SaleRow = Prisma.SaleGetPayload<{ select: typeof saleSelect }>;

/** Find all products that a sale would apply to, with their current prices. */
export const findAffectedProducts = async (targets: {
  products?: string[] | undefined;
  categories?: string[] | undefined;
  brands?: string[] | undefined;
}): Promise<
  Array<{ id: string; name: string; price: number; brandId: string | null; categoryIds: string[] }>
> => {
  const productIds = new Set<string>(targets.products ?? []);
  const categoryIds = targets.categories ?? []; // already expanded by the caller
  const brandIds = targets.brands ?? [];

  const where: Prisma.ProductWhereInput = { isActive: true };
  const conditions: Prisma.ProductWhereInput[] = [];

  if (productIds.size > 0) conditions.push({ id: { in: [...productIds] } });
  if (categoryIds.length > 0)
    conditions.push({ categories: { some: { categoryId: { in: categoryIds } } } });
  if (brandIds.length > 0) conditions.push({ brandId: { in: brandIds } });

  if (conditions.length > 0) where.OR = conditions;

  const products = await prisma.product.findMany({
    where,
    select: {
      id: true,
      name: true,
      price: true,
      brandId: true,
      categories: { select: { categoryId: true } },
    },
  });

  return products.map((p) => ({
    id: p.id,
    name: p.name,
    price: Number(p.price),
    brandId: p.brandId ?? null,
    categoryIds: p.categories.map((c) => c.categoryId),
  }));
};

/** Whether a sale applies to a product (mirrors pricing.service.saleAppliesToProduct). */
const saleAppliesToProduct = (
  saleTargets: {
    products?: string[] | undefined;
    categories?: string[] | undefined;
    brands?: string[] | undefined;
  },
  product: { id: string; brandId?: string | null | undefined; categoryIds: string[] },
): boolean => {
  if (saleTargets.products?.includes(product.id)) return true;
  if (saleTargets.categories?.some((cat) => product.categoryIds.includes(cat))) return true;
  if (product.brandId && saleTargets.brands?.includes(product.brandId)) return true;
  return false;
};

/** Count the active products a sale's targets reach (shown in the admin list and detail). */
export const countAffectedProducts = async (targets: PublicSale["targets"]): Promise<number> => {
  if (
    (targets.products ?? []).length === 0 &&
    (targets.categories ?? []).length === 0 &&
    (targets.brands ?? []).length === 0
  ) {
    return 0;
  }
  // A category target covers its subcategories (§5.1).
  const expanded = {
    ...targets,
    categories: await expandCategoryTargets(targets.categories ?? []),
  };
  const products = await findAffectedProducts(expanded);
  return products.filter((product) => saleAppliesToProduct(expanded, product)).length;
};

const toAdminSale = async (row: SaleRow): Promise<AdminSale> => {
  const targets = (row.targets as PublicSale["targets"]) ?? {};
  const affected = await countAffectedProducts(targets);
  return {
    id: row.id,
    name: row.name,
    discountType: row.discountType,
    value: Number(row.value),
    targets,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    isActive: row.isActive,
    campaignId: row.campaignId ?? null,
    archivedAt: row.archivedAt,
    affectedProductCount: affected,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
};

export const listSalesForAdmin = async (): Promise<AdminSale[]> => {
  const rows = await prisma.sale.findMany({
    select: saleSelect,
    orderBy: [{ startsAt: "desc" }, { name: "asc" }],
  });
  const result: AdminSale[] = [];
  for (const row of rows) {
    result.push(await toAdminSale(row));
  }
  return result;
};

export const listSalesPublic = async (): Promise<PublicSale[]> => {
  if (!(await isFeatureEnabled("timedSales"))) return [];

  const ctx: PricingContext = { now: new Date(), timedSalesEnabled: true };
  const sales = await getLiveSales(ctx);
  return sales.map((s) => ({
    id: s.id,
    name: s.name,
    discountType: s.discountType,
    value: s.value,
    targets: s.targets,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    isActive: true,
  }));
};

export const getSaleForAdmin = async (id: string): Promise<AdminSale> => {
  const row = await prisma.sale.findUnique({
    where: { id },
    select: saleSelect,
  });
  if (!row) throw new NotFoundError("Sale not found");
  return toAdminSale(row);
};

export const createSale = async (data: {
  name: string;
  discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  value: number;
  targets: {
    products?: string[] | undefined;
    categories?: string[] | undefined;
    brands?: string[] | undefined;
  };
  startsAt: Date;
  endsAt?: Date | null | undefined;
  isActive?: boolean | undefined;
  campaignId?: string | null | undefined;
}): Promise<AdminSale> => {
  // Validate dates.
  if (data.endsAt && data.endsAt <= data.startsAt) {
    throw new BadRequestError("End date must be after start date");
  }

  // Validate campaign membership: if a campaignId is given, the sale window must be inside the campaign's.
  if (data.campaignId) {
    const campaign = await prisma.campaign.findUnique({
      where: { id: data.campaignId },
      select: { id: true, isActive: true, startsAt: true, endsAt: true },
    });
    if (!campaign) throw new BadRequestError("Campaign not found");
    if (!campaign.isActive) throw new BadRequestError("Cannot add a sale to an inactive campaign");
    const cStarts = new Date(campaign.startsAt);
    const cEnds = campaign.endsAt ? new Date(campaign.endsAt) : null;
    if (new Date(data.startsAt) < cStarts) {
      throw new BadRequestError("Sale starts before its campaign starts");
    }
    if (cEnds && new Date(data.startsAt) >= cEnds) {
      throw new BadRequestError("Sale starts after its campaign ends");
    }
    if (data.endsAt && cEnds && new Date(data.endsAt) > cEnds) {
      throw new BadRequestError("Sale ends after its campaign ends");
    }
  }

  const row = await prisma.sale.create({
    data: {
      name: data.name.trim(),
      discountType: data.discountType,
      value: data.value,
      targets: data.targets,
      startsAt: data.startsAt,
      endsAt: data.endsAt ?? null,
      isActive: data.isActive ?? true,
      campaignId: data.campaignId ?? null,
    },
    select: saleSelect,
  });

  await afterDealChange("deal change");
  return toAdminSale(row);
};

export const updateSale = async (
  id: string,
  data: {
    name?: string | undefined;
    discountType?: "PERCENTAGE" | "FIXED_AMOUNT" | undefined;
    value?: number | undefined;
    targets?:
      | {
          products?: string[] | undefined;
          categories?: string[] | undefined;
          brands?: string[] | undefined;
        }
      | undefined;
    startsAt?: Date | undefined;
    endsAt?: Date | null | undefined;
    isActive?: boolean | undefined;
    campaignId?: string | null | undefined;
  },
): Promise<AdminSale> => {
  const existing = await prisma.sale.findUnique({ where: { id }, select: saleSelect });
  if (!existing) throw new NotFoundError("Sale not found");

  const changes: Prisma.SaleUncheckedUpdateInput = {};
  if (data.name !== undefined) changes.name = data.name.trim();
  if (data.discountType !== undefined) changes.discountType = data.discountType;
  if (data.value !== undefined) changes.value = data.value;
  if (data.targets !== undefined) changes.targets = data.targets;
  if (data.startsAt !== undefined) changes.startsAt = data.startsAt;
  if (data.endsAt !== undefined) changes.endsAt = data.endsAt ?? null;
  if (data.isActive !== undefined) changes.isActive = data.isActive;
  if (data.campaignId !== undefined) changes.campaignId = data.campaignId ?? null;

  // The value must suit the type it will have after this change (percentages 1–90, fixed amounts above 0).
  if (data.value !== undefined || data.discountType !== undefined) {
    validateSaleValue(
      data.discountType ?? existing.discountType,
      data.value ?? Number(existing.value),
    );
  }

  // Validate dates with existing values as fallback.
  const startsAt = data.startsAt ?? new Date(existing.startsAt);
  const endsAt = data.endsAt !== undefined ? data.endsAt : existing.endsAt;
  if (endsAt && endsAt <= startsAt) {
    throw new BadRequestError("End date must be after start date");
  }

  // Validate campaign membership if campaign is being set/changed.
  const campaignId = data.campaignId !== undefined ? data.campaignId : existing.campaignId;
  if (campaignId) {
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, isActive: true, startsAt: true, endsAt: true },
    });
    if (!campaign) throw new BadRequestError("Campaign not found");
    if (!campaign.isActive) throw new BadRequestError("Cannot add a sale to an inactive campaign");
    const cStarts = new Date(campaign.startsAt);
    const cEnds = campaign.endsAt ? new Date(campaign.endsAt) : null;
    if (startsAt < cStarts) {
      throw new BadRequestError("Sale starts before its campaign starts");
    }
    if (cEnds && startsAt >= cEnds) {
      throw new BadRequestError("Sale starts after its campaign ends");
    }
    if (endsAt && cEnds && endsAt > cEnds) {
      throw new BadRequestError("Sale ends after its campaign ends");
    }
  }

  const row = await prisma.sale.update({ where: { id }, data: changes, select: saleSelect });

  await afterDealChange("deal change");
  return toAdminSale(row);
};

export const switchSale = async (id: string, isActive: boolean): Promise<AdminSale> => {
  const row = await prisma.sale.update({
    where: { id },
    data: { isActive },
    select: saleSelect,
  });

  await afterDealChange("deal change");
  return toAdminSale(row);
};

export const archiveSale = async (id: string): Promise<void> => {
  const row = await prisma.sale.findUnique({ where: { id }, select: { id: true, isActive: true } });
  if (!row) throw new NotFoundError("Sale not found");

  await prisma.sale.update({
    where: { id },
    data: { isActive: false, archivedAt: new Date() },
  });

  await afterDealChange("deal change");
};

export const copySale = async (id: string, newName: string): Promise<AdminSale> => {
  const original = await prisma.sale.findUnique({
    where: { id },
    select: saleSelect,
  });
  if (!original) throw new NotFoundError("Sale not found");

  const row = await prisma.sale.create({
    data: {
      name: newName.trim(),
      discountType: original.discountType,
      value: Number(original.value),
      targets: original.targets as Prisma.InputJsonValue,
      startsAt: original.startsAt,
      endsAt: original.endsAt,
      isActive: false, // copies start off
      campaignId: null, // copies start outside any campaign
    },
    select: saleSelect,
  });

  await afterDealChange("deal change");
  return toAdminSale(row);
};

/**
 * Preview a proposed sale: affected products, old and new prices, skipped
 * items, overlaps with other live sales (§8 preview).
 */
export const previewSale = async (data: {
  name: string;
  discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  value: number;
  targets: {
    products?: string[] | undefined;
    categories?: string[] | undefined;
    brands?: string[] | undefined;
  };
  startsAt: Date;
  endsAt?: Date | null | undefined;
}): Promise<SalePreview> => {
  // Build a temporary LiveSale for pricing.
  const proposed: LiveSale = {
    id: "preview",
    name: data.name,
    discountType: data.discountType,
    value: data.value,
    targets: data.targets,
    startsAt: data.startsAt,
    endsAt: data.endsAt ?? null,
    campaignId: null,
  };

  // A category target covers its subcategories (§5.1).
  const expandedTargets = {
    ...data.targets,
    categories: await expandCategoryTargets(data.targets.categories ?? []),
  };
  const products = await findAffectedProducts(expandedTargets);
  const now = new Date();

  // Fetch currently live sales to detect overlaps.
  const ctx: PricingContext = { now, timedSalesEnabled: true };
  const liveSales = await getLiveSales(ctx);

  const affectedProducts: SalePreview["affectedProducts"] = [];
  const skippedProducts: SalePreview["skippedProducts"] = [];
  const overlappingSales: SalePreview["overlappingSales"] = [];

  for (const product of products) {
    // Does this sale apply to the product?
    if (!saleAppliesToProduct(expandedTargets, product)) continue;

    // Price the item with just this proposed sale.
    const regularPrice = product.price;
    const priced = priceItem(regularPrice, [proposed]);

    if (priced.dealType === null) {
      // The sale didn't lower the price (skipped).
      skippedProducts.push({
        productId: product.id,
        productName: product.name,
        reason: "zero_or_below",
      });
      continue;
    }

    // Check for overlaps: another live sale that also applies to this product.
    const overlaps = liveSales.filter((s) => saleAppliesToProduct(s.targets, product));
    for (const overlap of overlaps) {
      overlappingSales.push({
        saleId: overlap.id,
        saleName: overlap.name,
        productId: product.id,
      });
    }

    affectedProducts.push({
      productId: product.id,
      productName: product.name,
      oldPrice: regularPrice,
      newPrice: priced.unitPrice,
      savings: priced.savingsPerUnit,
      dealEndsAt: priced.dealEndsAt,
    });
  }

  return {
    sale: {
      id: "preview",
      name: data.name,
      discountType: data.discountType,
      value: data.value,
      targets: data.targets,
      startsAt: data.startsAt,
      endsAt: data.endsAt ?? null,
      isActive: true,
      campaignId: null,
      archivedAt: null,
    },
    affectedProducts,
    skippedProducts,
    overlappingSales,
  };
};
