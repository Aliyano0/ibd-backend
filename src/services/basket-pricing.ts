/**
 * Basket pricing (spec 057 §5.2 and §5.3): pure functions, no database.
 *
 * - Quantity deals ("buy more, save more"): each unit gets the lowest of its regular price, the best live sale
 *   and the best quantity-deal tier it qualifies for. All are worked out from the regular price (§5.1, §5.2).
 * - Spend and save: counts and discounts only the full-price items (§5.3).
 *
 * The live deals are read by `live-deals.service.ts`; the quote and the order call both (phase 3b).
 */
import {
  applyDiscountToPrice,
  priceItem,
  saleAppliesToProduct,
  type LiveSale,
  type PricableProduct,
} from "@services/pricing.service.js";

export type DiscountType = "PERCENTAGE" | "FIXED_AMOUNT";
export type QuantityScope = "SAME_PRODUCT" | "MIXED_GROUP";

export interface QuantityTier {
  /** Units needed (at least 2) */
  minQuantity: number;
  type: DiscountType;
  value: number;
}

/** A quantity deal that is live now, targets already expanded to include subcategories. */
export interface LiveQuantityDeal {
  id: string;
  name: string;
  scope: QuantityScope;
  targets: LiveSale["targets"];
  tiers: QuantityTier[];
  startsAt: Date;
  endsAt: Date | null;
  campaignId?: string | null;
}

/** A spend-and-save deal that is live now. */
export interface LiveSpendDeal {
  id: string;
  name: string;
  minimum: number;
  discountType: DiscountType;
  value: number;
  /** Cap on the saving, for percentage deals */
  maximum: number | null;
  startsAt: Date;
  endsAt: Date | null;
  campaignId?: string | null;
}

export interface BasketLine {
  /** The caller's own id for the line (a cart line id, an index…), echoed back */
  key: string;
  product: PricableProduct;
  variantId: string | null;
  /** The option's price when the line has one, otherwise the product's */
  regularUnitPrice: number;
  quantity: number;
}

/** "Add N more to get …": the nearest quantity tier that would lower this line's price. */
export interface QuantityHint {
  dealId: string;
  dealName: string;
  minQuantity: number;
  unitsToAdd: number;
  discountType: DiscountType;
  value: number;
  /** The unit price once the tier is reached */
  unitPriceAtTier: number;
}

export interface PricedBasketLine {
  key: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  regularUnitPrice: number;
  unitPrice: number;
  lineTotal: number;
  /** What set the price: a sale, a quantity deal, or nothing */
  dealType: "SALE" | "QUANTITY" | null;
  dealName: string | null;
  dealEndsAt: Date | null;
  savingsPerUnit: number;
  /** No sale or quantity price lowered it (an old `originalPrice` markdown does not count). §5.3 */
  isFullPrice: boolean;
  nextTier: QuantityHint | null;
}

/** Which deal and tier gave the lowest price for this many units, or null when none lowers it. */
const bestTierPrice = (
  deal: LiveQuantityDeal,
  count: number,
  regularPrice: number,
): { price: number; tier: QuantityTier } | null => {
  let best: { price: number; tier: QuantityTier } | null = null;
  for (const tier of deal.tiers) {
    if (tier.minQuantity > count) continue;
    const applied = applyDiscountToPrice(tier.type, tier.value, regularPrice, deal.id);
    if (!applied) continue;
    if (!best || applied.price < best.price) best = { price: applied.price, tier };
  }
  return best;
};

/**
 * Prices every line: sale first, then quantity deals, the lowest wins (§5.1, §5.2).
 *
 * - `SAME_PRODUCT` counts the units of one product, all options together. `MIXED_GROUP` counts the units of
 *   all targeted items together.
 * - Every eligible unit counts toward the minimum, even one that a sale makes cheaper.
 * - On a tie the sale stays the winner (it is checked first).
 */
export const priceBasketLines = (
  lines: BasketLine[],
  sales: LiveSale[],
  quantityDeals: LiveQuantityDeal[],
): PricedBasketLine[] => {
  // Units per deal: by product for SAME_PRODUCT, one total for MIXED_GROUP.
  const counts = new Map<string, Map<string, number>>();
  for (const deal of quantityDeals) {
    const perKey = new Map<string, number>();
    for (const line of lines) {
      if (!saleAppliesToProduct(deal, line.product)) continue;
      const key = deal.scope === "SAME_PRODUCT" ? line.product.id : "*";
      perKey.set(key, (perKey.get(key) ?? 0) + line.quantity);
    }
    counts.set(deal.id, perKey);
  }

  return lines.map((line) => {
    const regular = line.regularUnitPrice;
    const applicableSales = sales.filter((sale) => saleAppliesToProduct(sale, line.product));
    const sold = priceItem(regular, applicableSales);

    let unitPrice = sold.unitPrice;
    let dealType: PricedBasketLine["dealType"] = sold.dealType;
    let dealName = sold.dealName;
    let dealEndsAt = sold.dealEndsAt;

    let nextTier: QuantityHint | null = null;

    for (const deal of quantityDeals) {
      if (!saleAppliesToProduct(deal, line.product)) continue;
      const key = deal.scope === "SAME_PRODUCT" ? line.product.id : "*";
      const count = counts.get(deal.id)?.get(key) ?? 0;

      const reached = bestTierPrice(deal, count, regular);
      if (reached && reached.price < unitPrice) {
        unitPrice = reached.price;
        dealType = "QUANTITY";
        dealName = deal.name;
        dealEndsAt = deal.endsAt;
      }
    }

    // The hint comes from tiers not yet reached, judged against the final price.
    for (const deal of quantityDeals) {
      if (!saleAppliesToProduct(deal, line.product)) continue;
      const key = deal.scope === "SAME_PRODUCT" ? line.product.id : "*";
      const count = counts.get(deal.id)?.get(key) ?? 0;
      for (const tier of deal.tiers) {
        if (tier.minQuantity <= count) continue;
        const applied = applyDiscountToPrice(tier.type, tier.value, regular, deal.id);
        if (!applied || applied.price >= unitPrice) continue;
        const candidate: QuantityHint = {
          dealId: deal.id,
          dealName: deal.name,
          minQuantity: tier.minQuantity,
          unitsToAdd: tier.minQuantity - count,
          discountType: tier.type,
          value: tier.value,
          unitPriceAtTier: applied.price,
        };
        if (
          !nextTier ||
          candidate.unitsToAdd < nextTier.unitsToAdd ||
          (candidate.unitsToAdd === nextTier.unitsToAdd &&
            candidate.unitPriceAtTier < nextTier.unitPriceAtTier)
        ) {
          nextTier = candidate;
        }
      }
    }

    return {
      key: line.key,
      productId: line.product.id,
      variantId: line.variantId,
      quantity: line.quantity,
      regularUnitPrice: regular,
      unitPrice,
      lineTotal: unitPrice * line.quantity,
      dealType,
      dealName,
      dealEndsAt,
      savingsPerUnit: regular - unitPrice,
      isFullPrice: dealType === null,
      nextTier,
    };
  });
};

/** What a spend-and-save deal would take off for this full-price total. Whole rupees, never below zero. */
export const spendDealSaving = (deal: LiveSpendDeal, fullPriceTotal: number): number => {
  if (fullPriceTotal < deal.minimum) return 0;
  let saving: number;
  if (deal.discountType === "PERCENTAGE") {
    if (deal.value < 1 || deal.value > 90) return 0;
    saving = Math.floor((fullPriceTotal * deal.value) / 100);
    if (deal.maximum !== null) saving = Math.min(saving, deal.maximum);
  } else {
    saving = deal.value;
  }
  return Math.max(0, Math.min(saving, fullPriceTotal));
};

export interface SpendDealResult {
  dealId: string;
  dealName: string;
  minimum: number;
  /** Rupees off the full-price goods */
  saving: number;
  dealEndsAt: Date | null;
}

/** "Spend Rs. X more to save Rs. Y": the nearest deal not yet reached whose saving beats the current one. */
export interface SpendHint {
  dealId: string;
  dealName: string;
  minimum: number;
  /** Full-price goods still to add */
  remaining: number;
  /** The saving once the minimum is spent (on exactly the minimum) */
  savingAtMinimum: number;
}

export interface SpendOutcome {
  applied: SpendDealResult | null;
  hint: SpendHint | null;
}

/**
 * Works out spend and save on the full-price total (§5.3): with several live deals the biggest saving applies.
 * A tie goes to the deal with the higher minimum, then the earlier id, so the answer never flips between calls.
 */
export const evaluateSpendDeals = (
  deals: LiveSpendDeal[],
  fullPriceTotal: number,
): SpendOutcome => {
  let applied: SpendDealResult | null = null;
  let appliedDeal: LiveSpendDeal | null = null;

  for (const deal of deals) {
    const saving = spendDealSaving(deal, fullPriceTotal);
    if (saving <= 0) continue;
    const better =
      !applied ||
      saving > applied.saving ||
      (saving === applied.saving &&
        appliedDeal !== null &&
        (deal.minimum > appliedDeal.minimum ||
          (deal.minimum === appliedDeal.minimum && deal.id < appliedDeal.id)));
    if (better) {
      applied = {
        dealId: deal.id,
        dealName: deal.name,
        minimum: deal.minimum,
        saving,
        dealEndsAt: deal.endsAt,
      };
      appliedDeal = deal;
    }
  }

  let hint: SpendHint | null = null;
  const currentSaving = applied?.saving ?? 0;
  for (const deal of deals) {
    if (fullPriceTotal >= deal.minimum) continue;
    const savingAtMinimum = spendDealSaving(deal, deal.minimum);
    if (savingAtMinimum <= currentSaving) continue;
    const candidate: SpendHint = {
      dealId: deal.id,
      dealName: deal.name,
      minimum: deal.minimum,
      remaining: deal.minimum - fullPriceTotal,
      savingAtMinimum,
    };
    if (!hint || candidate.remaining < hint.remaining) hint = candidate;
  }

  return { applied, hint };
};

/** The sum of the lines' totals that no sale or quantity price lowered (§5.3). */
export const fullPriceTotal = (lines: PricedBasketLine[]): number =>
  lines.reduce((sum, line) => (line.isFullPrice ? sum + line.lineTotal : sum), 0);
