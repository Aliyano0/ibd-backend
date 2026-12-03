/**
 * One basket, one price (spec 057 §5, §8).
 *
 * The quote, the web order, saved checkouts, the account cart and manual orders all price a basket here, so
 * they cannot disagree. The browser never calculates a deal.
 *
 * Order of work:
 *   1. every line: the lowest of its regular price, the best live sale and the best quantity-deal tier (§5.1, §5.2);
 *   2. spend and save and the promo code both work on the **full-price** goods only (§5.3);
 *   3. only the bigger saving applies; a tie goes to spend and save. A code that loses is not used.
 *
 * Delivery and gift wrap are not decided here. The free-delivery threshold uses `subtotal` (goods after item and
 * kit prices, before these discounts) and gift wrap stays outside all of it, as promo codes always have.
 */
import { isFeatureEnabled } from "@services/store-settings.service.js";
import { getLiveSales, type LiveSale, type PricableProduct } from "@services/pricing.service.js";
import { getLiveQuantityDeals, getLiveSpendDeals } from "@services/live-deals.service.js";
import {
  evaluateSpendDeals,
  fullPriceTotal as sumFullPrice,
  priceBasketLines,
  type BasketLine,
  type LiveQuantityDeal,
  type LiveSpendDeal,
  type PricedBasketLine,
  type SpendOutcome,
} from "@services/basket-pricing.js";
import { validatePromoCode } from "@services/promoCode.service.js";

/** The deals that are live right now, read once per request. */
export interface DealContext {
  sales: LiveSale[];
  quantityDeals: LiveQuantityDeal[];
  spendDeals: LiveSpendDeal[];
}

export const loadDealContext = async (now: Date = new Date()): Promise<DealContext> => {
  const [timedSalesOn, quantityDeals, spendDeals] = await Promise.all([
    isFeatureEnabled("timedSales"),
    getLiveQuantityDeals(now),
    getLiveSpendDeals(now),
  ]);
  const sales = timedSalesOn ? await getLiveSales({ now, timedSalesEnabled: true }) : [];
  return { sales, quantityDeals, spendDeals };
};

/** What happened to the promo code the shopper typed (§5.3). */
export type PromoOutcome =
  | { status: "none" }
  | {
      status: "applied";
      promoCodeId: string;
      code: string;
      discountType: "PERCENTAGE" | "FIXED_AMOUNT";
      discountValue: number;
      discountAmount: number;
    }
  /** The code itself is no good (unknown, expired, used up, minimum not met, or nothing full-price to discount) */
  | { status: "invalid"; message: string }
  /** The code is fine but spend and save saves at least as much, so it is not used (and not counted as used) */
  | { status: "beaten"; code: string; wouldSave: number; message: string };

export interface PricedBasket {
  lines: PricedBasketLine[];
  /** Goods after item and kit prices; the basis for the free-delivery threshold */
  subtotal: number;
  /** The part of `subtotal` no sale or quantity price lowered: what spend and save and the code work on */
  fullPriceTotal: number;
  /** What sales and quantity prices already took off (informational: it is inside `subtotal`) */
  autoDiscountAmount: number;
  autoDiscountName: string | null;
  spend: SpendOutcome;
  promo: PromoOutcome;
  /** The order-level saving: the code's, or spend and save's, never both */
  discountAmount: number;
  /** Set when `discountAmount` is spend and save's */
  spendDealName: string | null;
  /** Set when `discountAmount` is the code's */
  promoCodeId: string | null;
}

const money = (value: number) => `Rs. ${value.toLocaleString("en-PK")}`;

export const priceBasket = async (
  lines: BasketLine[],
  ctx: DealContext,
  options: {
    promoCode?: string | undefined;
    userId?: string | undefined;
    /** What kits add to the goods total (spec 057 §6). A kit is never full price: it is left out of spend and save and of a code. */
    kitsTotal?: number | undefined;
  } = {},
): Promise<PricedBasket> => {
  const priced = priceBasketLines(lines, ctx.sales, ctx.quantityDeals);
  const kitsTotal = options.kitsTotal ?? 0;
  const subtotal = priced.reduce((sum, line) => sum + line.lineTotal, 0) + kitsTotal;
  const fullPrice = sumFullPrice(priced);

  let autoDiscountAmount = 0;
  let autoDiscountName: string | null = null;
  for (const line of priced) {
    if (line.dealType === null) continue;
    autoDiscountAmount += line.savingsPerUnit * line.quantity;
    autoDiscountName ??= line.dealName;
  }

  const spend = evaluateSpendDeals(ctx.spendDeals, fullPrice);

  let promo: PromoOutcome = { status: "none" };
  const code = options.promoCode?.trim();
  if (code) {
    if (subtotal > 0 && fullPrice === 0) {
      // Spec 057 §5.3: with no full-price item (everything on sale or in a kit) the code has nothing to work on.
      promo = {
        status: "invalid",
        message: `This promo code does not apply to sale items${kitsTotal > 0 ? " or kits" : ""}`,
      };
    } else {
      // Minimum, percentage and cap all use the full-price goods only. With no deal live this is the subtotal.
      const result = await validatePromoCode(code, fullPrice, options.userId);
      if (!result.valid) {
        const countedOnFullPrice = result.reason === "min_order" && fullPrice < subtotal;
        promo = {
          status: "invalid",
          message: `${result.message ?? "Invalid promo code"}${countedOnFullPrice ? " (counting only items that are not on sale)" : ""}`,
        };
      } else {
        const promoSaving = result.discountAmount ?? 0;
        if (spend.applied && spend.applied.saving >= promoSaving) {
          promo = {
            status: "beaten",
            code: result.code ?? code,
            wouldSave: promoSaving,
            message: `"${spend.applied.dealName}" saves ${money(spend.applied.saving)}, which is at least what ${result.code ?? code} would save (${money(promoSaving)}), so the code was not used.`,
          };
        } else {
          promo = {
            status: "applied",
            promoCodeId: result.promoCodeId as string,
            code: result.code ?? code,
            discountType: result.discountType as "PERCENTAGE" | "FIXED_AMOUNT",
            discountValue: result.discountValue ?? 0,
            discountAmount: promoSaving,
          };
        }
      }
    }
  }

  let discountAmount = 0;
  let spendDealName: string | null = null;
  let promoCodeId: string | null = null;
  if (promo.status === "applied") {
    discountAmount = promo.discountAmount;
    promoCodeId = promo.promoCodeId;
  } else if (spend.applied) {
    discountAmount = spend.applied.saving;
    spendDealName = spend.applied.dealName;
  }

  return {
    lines: priced,
    subtotal,
    fullPriceTotal: fullPrice,
    autoDiscountAmount,
    autoDiscountName,
    spend,
    promo,
    discountAmount,
    spendDealName,
    promoCodeId,
  };
};

/** The minimal product shape the engine needs, from a stored product row. */
export const toPricableProduct = (product: {
  id: string;
  price: unknown;
  brandId?: string | null | undefined;
  categories: Array<{ categoryId: string }>;
}): PricableProduct => ({
  id: product.id,
  price: Number(product.price),
  brandId: product.brandId ?? null,
  categoryIds: product.categories.map((c) => c.categoryId),
});
