/**
 * `Product.currentPrice` (spec 057 §7.4): the listing price while a timed sale applies.
 *
 * It exists for the price filter and sort only; orders never read it, and quantity deals do not change it.
 * Empty means `price`. It is on the same basis as `price` (the product's own price), so a sale lowers it the
 * way it lowers the card's price.
 *
 * Refreshed after any deal, switch, product, category or brand change and at every boundary, and
 * rewritten only for rows whose value actually changes.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import {
  getLiveSales,
  isTimedSalesEnabled,
  priceItem,
  saleAppliesToProduct,
} from "@services/pricing.service.js";
import logger from "@utils/logger.js";

const CHUNK = 100;

export const refreshListingPrices = async (
  now: Date = new Date(),
): Promise<{ set: number; cleared: number }> => {
  const sales = (await isTimedSalesEnabled())
    ? await getLiveSales({ now, timedSalesEnabled: true })
    : [];

  if (sales.length === 0) {
    const cleared = await prisma.product.updateMany({
      where: { currentPrice: { not: null } },
      data: { currentPrice: null },
    });
    return { set: 0, cleared: cleared.count };
  }

  const productIds = [...new Set(sales.flatMap((sale) => sale.targets.products ?? []))];
  const categoryIds = [...new Set(sales.flatMap((sale) => sale.targets.categories ?? []))];
  const brandIds = [...new Set(sales.flatMap((sale) => sale.targets.brands ?? []))];
  const reach: Prisma.ProductWhereInput[] = [];
  if (productIds.length > 0) reach.push({ id: { in: productIds } });
  if (categoryIds.length > 0)
    reach.push({ categories: { some: { categoryId: { in: categoryIds } } } });
  if (brandIds.length > 0) reach.push({ brandId: { in: brandIds } });

  const rows = await prisma.product.findMany({
    where: { OR: reach },
    // `brandId` is hidden by the client's global omit, so it is asked for by name.
    select: {
      id: true,
      price: true,
      currentPrice: true,
      brandId: true,
      categories: { select: { categoryId: true } },
    },
  });

  const onSale = new Set<string>();
  const writes: Array<{ id: string; price: number }> = [];
  for (const row of rows) {
    const regular = Number(row.price);
    const applicable = sales.filter((sale) =>
      saleAppliesToProduct(sale, {
        id: row.id,
        price: regular,
        brandId: row.brandId ?? null,
        categoryIds: row.categories.map((c) => c.categoryId),
      }),
    );
    const priced = priceItem(regular, applicable);
    if (!priced.dealType) continue;
    onSale.add(row.id);
    if (row.currentPrice === null || Number(row.currentPrice) !== priced.unitPrice) {
      writes.push({ id: row.id, price: priced.unitPrice });
    }
  }

  for (let i = 0; i < writes.length; i += CHUNK) {
    await prisma.$transaction(
      writes
        .slice(i, i + CHUNK)
        .map((w) =>
          prisma.product.update({ where: { id: w.id }, data: { currentPrice: w.price } }),
        ),
    );
  }

  const cleared = await prisma.product.updateMany({
    where: { currentPrice: { not: null }, id: { notIn: [...onSale] } },
    data: { currentPrice: null },
  });

  return { set: writes.length, cleared: cleared.count };
};

/** Refresh, never failing the write that asked for it: a stale listing price is fixed by the next refresh. */
export const refreshListingPricesSafely = async (reason: string): Promise<void> => {
  try {
    const result = await refreshListingPrices();
    if (result.set > 0 || result.cleared > 0) {
      logger.info("[Deals] Listing prices refreshed", { reason, ...result });
    }
  } catch (error) {
    logger.error("[Deals] Could not refresh listing prices", {
      reason,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
