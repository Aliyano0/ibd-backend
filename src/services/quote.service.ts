/**
 * Price quote (spec 057 §8): `POST /orders/quote`.
 *
 * Prices a cart without placing an order: every line with its regular price, price, deal and end date, spend
 * and save, the promo code, delivery, gift wrap and the total. Cart and checkout show exactly this, and the order
 * is priced by the same code (`basket.service.ts`), so the two cannot disagree. The browser never calculates a deal.
 *
 * A quote never fails because of one bad line: a product that is gone, or an option not chosen, is reported on its
 * own and left out of the totals. It never marks a promo code as used and never touches stock.
 */
import { prisma } from "@config/database.js";
import { getGiftWrapContext, isWrapStillAllowed, feeForLine } from "@services/gift-wrap.service.js";
import { priceDelivery } from "@services/delivery-pricing.js";
import {
  loadDealContext,
  priceBasket,
  toPricableProduct,
  type PromoOutcome,
} from "@services/basket.service.js";
import {
  kitsTotal,
  resolveKits,
  toKitLineView,
  type KitLineView,
} from "@services/kit-basket.service.js";
import type {
  BasketLine,
  QuantityHint,
  SpendHint,
  SpendDealResult,
} from "@services/basket-pricing.js";
import type { QuoteInput } from "@validators/quote.validator.js";

export interface QuoteLine {
  /** Position in the request, so the storefront can match answers to its lines */
  index: number;
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  quantity: number;
  regularUnitPrice: number;
  unitPrice: number;
  lineTotal: number;
  /** What set the price: a sale or a quantity deal */
  dealType: "SALE" | "QUANTITY" | null;
  dealName: string | null;
  /** When the deal ends, for "Ends …" */
  dealEndsAt: Date | null;
  savingsPerUnit: number;
  /** "Add 2 more to save 20%" */
  nextTier: QuantityHint | null;
  giftWrap: boolean;
  giftWrapFee: number;
  /** False when the stock is short; the order will refuse, the quote still shows the price */
  inStock: boolean;
  availableQuantity: number;
}

export type UnavailableReason = "PRODUCT_UNAVAILABLE" | "OPTION_UNAVAILABLE" | "OPTION_REQUIRED";

export interface QuoteUnavailableLine {
  index: number;
  productId: string;
  variantId: string | null;
  reason: UnavailableReason;
  message: string;
}

/** The promo outcome as the storefront sees it (no internal ids). */
export type QuotePromo =
  | { status: "none" }
  | {
      status: "applied";
      code: string;
      discountType: "PERCENTAGE" | "FIXED_AMOUNT";
      discountValue: number;
      discountAmount: number;
    }
  | { status: "invalid"; message: string }
  | { status: "beaten"; code: string; wouldSave: number; message: string };

export interface Quote {
  lines: QuoteLine[];
  unavailable: QuoteUnavailableLine[];
  kits: KitLineView[];
  totals: {
    /** Goods after item prices; delivery is free from a threshold on this */
    subtotal: number;
    /** The order-level saving: the code's, or spend and save's */
    discountAmount: number;
    discountSource: "PROMO" | "SPEND_AND_SAVE" | null;
    /** 0 until a delivery method is sent, and while `deliveryPending` */
    shippingCost: number;
    giftWrapTotal: number;
    /** What the customer pays: subtotal + delivery − discount + gift wrap. The order's `expectedTotal`. */
    total: number;
  };
  /** What sales and quantity deals already took off (inside `subtotal`) */
  itemSavings: { amount: number; name: string | null };
  spend: {
    applied: SpendDealResult | null;
    /** "Spend Rs. 400 more to save Rs. 200" */
    hint: SpendHint | null;
  };
  promo: QuotePromo;
  shipping: { methodId: string; cost: number } | null;
  /** Prices by region are on and no province was sent: `totals` are goods only and delivery is still to come (spec 063) */
  deliveryPending: boolean;
}

const publicPromo = (promo: PromoOutcome): QuotePromo => {
  if (promo.status === "applied") {
    return {
      status: "applied",
      code: promo.code,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      discountAmount: promo.discountAmount,
    };
  }
  return promo;
};

export const quoteBasket = async (
  input: QuoteInput,
  options: { userId?: string | undefined; staff?: boolean | undefined } = {},
): Promise<Quote> => {
  const staff = options.staff === true;
  const wrapCtx = await getGiftWrapContext();

  const productIds = [...new Set(input.items.map((item) => item.productId))];
  const products =
    productIds.length === 0
      ? []
      : await prisma.product.findMany({
          where: { id: { in: productIds } },
          // `brandId` is hidden by the client's global omit; a brand sale needs it to price the line.
          omit: { brandId: false },
          include: { variants: true, categories: { select: { categoryId: true } } },
        });
  const byId = new Map(products.map((product) => [product.id, product]));

  const unavailable: QuoteUnavailableLine[] = [];
  const lines: BasketLine[] = [];
  const meta: Array<{
    index: number;
    name: string;
    variantName: string | null;
    giftWrap: boolean;
    giftWrapFee: number;
    inStock: boolean;
    availableQuantity: number;
  }> = [];

  input.items.forEach((item, index) => {
    const variantId = item.variantId ?? null;
    const skip = (reason: UnavailableReason, message: string) =>
      unavailable.push({ index, productId: item.productId, variantId, reason, message });

    const product = byId.get(item.productId);
    // Staff may sell a product hidden from the storefront (spec 054); a shopper may not.
    if (!product || (!product.isActive && !staff)) {
      skip("PRODUCT_UNAVAILABLE", "This product is no longer available");
      return;
    }

    let regularPrice = Number(product.price);
    let variantName: string | null = null;
    let availableQuantity = product.stockQuantity;

    if (variantId) {
      const variant = product.variants.find((option) => option.id === variantId);
      if (!variant || (!variant.isActive && !staff)) {
        skip("OPTION_UNAVAILABLE", `That option of ${product.name} is no longer available`);
        return;
      }
      regularPrice = Number(variant.price);
      variantName = variant.name;
      availableQuantity = variant.stockQuantity;
    } else if (product.variants.some((option) => option.isActive || staff)) {
      skip("OPTION_REQUIRED", `Choose a size or colour for ${product.name}`);
      return;
    }

    const wrapped = isWrapStillAllowed(wrapCtx, product, item.giftWrap === true);
    lines.push({
      key: String(index),
      product: toPricableProduct(product),
      variantId,
      regularUnitPrice: regularPrice,
      quantity: item.quantity,
    });
    meta.push({
      index,
      name: product.name,
      variantName,
      giftWrap: wrapped,
      giftWrapFee: feeForLine(wrapCtx, wrapped),
      inStock: availableQuantity >= item.quantity,
      availableQuantity,
    });
  });

  // Kits (spec 057 §6): priced at their set price, never full price. A kit that cannot be resolved (a choice not made,
  // a part gone) is reported and left out of the totals, like an unavailable line.
  const resolvedKits = await resolveKits(input.kits ?? []);
  const basket = await priceBasket(lines, await loadDealContext(), {
    promoCode: input.promoCode,
    userId: options.userId,
    kitsTotal: kitsTotal(resolvedKits),
  });

  // Delivery is worked out on goods after item prices, before spend and save and the code (as promo codes always
  // were). A bad or switched-off method is the shopper's mistake to fix, so it is an error, not a silent zero.
  const delivery = await priceDelivery({
    shippingMethodId: input.shippingMethodId,
    subtotal: basket.subtotal,
    destination: input.destination,
    allowPending: true,
    log: false,
  });
  const { shippingCost, deliveryPending } = delivery;
  const giftWrapTotal = meta.reduce((sum, entry) => sum + entry.giftWrapFee, 0);

  const quoteLines: QuoteLine[] = basket.lines.map((priced, position) => {
    const info = meta[position]!;
    const product = byId.get(priced.productId)!;
    return {
      index: info.index,
      productId: priced.productId,
      variantId: priced.variantId,
      name: product.name,
      variantName: info.variantName,
      quantity: priced.quantity,
      regularUnitPrice: priced.regularUnitPrice,
      unitPrice: priced.unitPrice,
      lineTotal: priced.lineTotal,
      dealType: priced.dealType,
      dealName: priced.dealName,
      dealEndsAt: priced.dealEndsAt,
      savingsPerUnit: priced.savingsPerUnit,
      nextTier: priced.nextTier,
      giftWrap: info.giftWrap,
      giftWrapFee: info.giftWrapFee,
      inStock: info.inStock,
      availableQuantity: info.availableQuantity,
    };
  });

  const quoteKits = resolvedKits.map(toKitLineView);

  return {
    lines: quoteLines,
    unavailable,
    kits: quoteKits,
    totals: {
      subtotal: basket.subtotal,
      discountAmount: basket.discountAmount,
      discountSource:
        basket.promoCodeId !== null
          ? "PROMO"
          : basket.spendDealName !== null
            ? "SPEND_AND_SAVE"
            : null,
      shippingCost,
      giftWrapTotal,
      total: basket.subtotal + shippingCost - basket.discountAmount + giftWrapTotal,
    },
    itemSavings: { amount: basket.autoDiscountAmount, name: basket.autoDiscountName },
    spend: { applied: basket.spend.applied, hint: basket.spend.hint },
    promo: publicPromo(basket.promo),
    shipping:
      delivery.shippingMethodId && !deliveryPending
        ? { methodId: delivery.shippingMethodId, cost: shippingCost }
        : null,
    deliveryPending,
  };
};
