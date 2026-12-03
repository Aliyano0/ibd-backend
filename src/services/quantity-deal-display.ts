/**
 * Quantity tiers for a product page (spec 057 §5.2, §8): "Buy 3 save 10%, buy 6 save 20%".
 *
 * Decided on every read, never stored in a cached answer, so a switch, edit or end shows at once. With the
 * `quantityDeals` switch off, or no live deal reaching the product, it costs no product query and answers `[]`.
 * The prices come from the same function the order uses; the browser never calculates a deal.
 */
import { prisma } from "@config/database.js";
import { applyDiscountToPrice, saleAppliesToProduct } from "@services/pricing.service.js";
import { getLiveQuantityDeals } from "@services/live-deals.service.js";
import type { DiscountType, QuantityScope } from "@services/basket-pricing.js";

export interface ProductQuantityTier {
  minQuantity: number;
  type: DiscountType;
  value: number;
  /** The unit price at this tier on the product's own price; null when the tier would take it to zero */
  unitPrice: number | null;
  /** The same by option id, for a product with options */
  variantUnitPrices?: Record<string, number | null>;
}

export interface ProductQuantityDeal {
  id: string;
  name: string;
  scope: QuantityScope;
  /** When the deal ends, for "Ends …" */
  endsAt: Date | null;
  tiers: ProductQuantityTier[];
}

export interface QuantityDealProductInput {
  id: string;
  price: unknown;
  /** `undefined` = not known, loaded here when a live deal targets brands. `null` = no brand. */
  brandId?: string | null | undefined;
  /** `undefined` = not known, loaded here when a live deal targets categories */
  categoryIds?: string[] | undefined;
  variants?: Array<{ id?: string; price: unknown }> | undefined;
}

export const getProductQuantityDeals = async (
  input: QuantityDealProductInput,
  now: Date = new Date(),
): Promise<ProductQuantityDeal[]> => {
  const deals = await getLiveQuantityDeals(now);
  if (deals.length === 0) return [];

  let brandId = input.brandId;
  let categoryIds = input.categoryIds;
  const needsBrand =
    brandId === undefined && deals.some((d) => (d.targets.brands ?? []).length > 0);
  const needsCategories =
    categoryIds === undefined && deals.some((d) => (d.targets.categories ?? []).length > 0);
  if (needsBrand || needsCategories) {
    // `brandId` is hidden by the client's global omit, so it is asked for by name.
    const row = await prisma.product.findUnique({
      where: { id: input.id },
      select: { brandId: true, categories: { select: { categoryId: true } } },
    });
    if (needsBrand) brandId = row?.brandId ?? null;
    if (needsCategories) categoryIds = (row?.categories ?? []).map((c) => c.categoryId);
  }

  const product = {
    id: input.id,
    price: Number(input.price),
    brandId,
    categoryIds: categoryIds ?? [],
  };
  const regular = Number(input.price);
  const options = (input.variants ?? []).filter(
    (option): option is { id: string; price: unknown } => typeof option.id === "string",
  );

  return deals
    .filter((deal) => saleAppliesToProduct(deal, product))
    .map((deal) => ({
      id: deal.id,
      name: deal.name,
      scope: deal.scope,
      endsAt: deal.endsAt,
      tiers: deal.tiers.map((tier) => ({
        minQuantity: tier.minQuantity,
        type: tier.type,
        value: tier.value,
        unitPrice: applyDiscountToPrice(tier.type, tier.value, regular, deal.id)?.price ?? null,
        ...(options.length > 0
          ? {
              variantUnitPrices: Object.fromEntries(
                options.map((option) => [
                  option.id,
                  applyDiscountToPrice(tier.type, tier.value, Number(option.price), deal.id)
                    ?.price ?? null,
                ]),
              ),
            }
          : {}),
      })),
    }));
};
