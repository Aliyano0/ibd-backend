import type { OrderStatus, PaymentMethod, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import { BadRequestError } from "@utils/errors.js";
import logger from "@utils/logger.js";
import { generateUniqueDisplayNumber } from "@utils/order-number.js";
import { cleanGiftMessage } from "@utils/gift-wrap.js";
import {
  assertGiftWrapAllowed,
  feeForLine,
  getGiftWrapContext,
} from "@services/gift-wrap.service.js";
import { variantRequiredError } from "@services/variant-selection.js";
import { loadDealContext, priceBasket, toPricableProduct } from "@services/basket.service.js";
import type { BasketLine, SpendDealResult } from "@services/basket-pricing.js";
import type { OrderSource, OrderChannel } from "@prisma/client";

/**
 * Spec 054 §4.1 — order steps shared by the web checkout and the staff manual
 * order screen. Phase 1 only moves code: the web path must behave exactly as it
 * did before, so these helpers keep the same validation order, prices, errors
 * and log messages as the original loops in `order.service.ts`.
 */

export const ORDER_OPTION_ADVICE =
  "Remove it from your cart, then add it again with the size or colour.";

/**
 * Addresses are stored as a JSON *string* by `createOrder`, but a row written some other way (fixtures, scripts)
 * can hold a JSON object. Accept both, so one such row cannot make an entire order list answer 500.
 */
export const parseAddress = (value: unknown): unknown =>
  typeof value === "string" ? JSON.parse(value) : value;

/** Spec 053 §5: the same shape on an original response and an idempotent replay. */
export const ORDER_CREATE_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phoneNumber: true,
} satisfies Prisma.UserSelect;

export const ORDER_CREATE_INCLUDE = {
  // Only the four fields the storefront's `Order.user` type uses. `user: true`
  // also returned the password hash, tokenVersion, lock state and googleId in
  // the order response — including on an idempotent replay (review 2026-11-30).
  user: { select: ORDER_CREATE_USER_SELECT },
  // Spec 054 §4.6: staff answers name the person who entered a manual order (null for web orders).
  createdByStaff: { select: { id: true, fullName: true } },
  promoCode: true,
  shippingMethod: true,
  items: {
    include: {
      product: {
        select: {
          id: true,
          name: true,
          slug: true,
          images: { take: 1, orderBy: { displayOrder: "asc" } },
        },
      },
    },
  },
} satisfies Prisma.OrderInclude;

export const shapeCreatedOrder = (
  order: Prisma.OrderGetPayload<{ include: typeof ORDER_CREATE_INCLUDE }>,
) => ({
  ...order,
  shippingAddress: parseAddress(order.shippingAddress),
  billingAddress: parseAddress(order.billingAddress),
});

export type OrderItemInput = {
  productId: string;
  variantId?: string | null | undefined;
  quantity: number;
  giftWrap?: boolean | undefined;
  giftMessage?: string | null | undefined;
};

// ManualOrderItemInput is defined below with price override support (spec 054)

export type PreparedOrderItem = {
  productId: string;
  variantId: string | null;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  productName: string;
  sku: string;
  variantName: string | null;
  variantAttributes: Record<string, string> | null;
  giftWrap: boolean;
  giftWrapFee: number;
  giftMessage: string | null;
  listUnitPrice?: number | null;
  /** Spec 057: the price before any deal and the deal that set this line's price (manual orders only today) */
  regularUnitPrice?: number | null;
  dealType?: string | null;
  dealName?: string | null;
  /** Kit parts only (spec 057 §6): the kit, how many, and the group the part lines share */
  kitId?: string | null;
  kitName?: string | null;
  kitGroupId?: string | null;
  kitQuantity?: number | null;
};

type GiftWrapContext = Awaited<ReturnType<typeof getGiftWrapContext>>;

/**
 * Catalogue line checks, prices and gift wrap for items supplied in the request
 * (the guest web checkout today; manual orders in phase 2). Prices always start
 * from the catalogue — an explicit staff override is applied by the caller.
 */
export const prepareCatalogueItems = async (
  items: OrderItemInput[],
  wrapCtx: GiftWrapContext,
): Promise<{ orderItems: PreparedOrderItem[]; subtotal: number; giftWrapTotal: number }> => {
  const orderItems: PreparedOrderItem[] = [];
  let subtotal = 0;

  for (const item of items) {
    const product = await prisma.product.findUnique({
      where: { id: item.productId },
      include: { variants: true },
    });

    if (!product || !product.isActive) {
      throw new BadRequestError("Product not available");
    }

    // Check variant if specified
    let variant = null;
    let variantName = null;
    let variantAttributes: Record<string, string> | null = null;

    if (item.variantId) {
      variant = await prisma.productVariant.findUnique({
        where: { id: item.variantId },
      });

      // The variant must be this product's own: its price is what gets charged (spec 051 §7.6).
      if (!variant || variant.productId !== product.id || !variant.isActive) {
        throw new BadRequestError(`Variant for ${product.name} is not available`);
      }

      if (variant.stockQuantity < item.quantity) {
        throw new BadRequestError(
          `Insufficient stock for "${product.name} - ${variant.name}". Only ${variant.stockQuantity} available`,
        );
      }

      variantName = variant.name;
      // Parse attributes string (stored as JSON string in DB)
      try {
        variantAttributes =
          typeof variant.attributes === "string"
            ? (JSON.parse(variant.attributes) as Record<string, string>)
            : variant.attributes;
      } catch {
        variantAttributes = null;
      }
    } else {
      if (product.variants.some((option) => option.isActive)) {
        throw variantRequiredError(product, ORDER_OPTION_ADVICE);
      }
      if (product.stockQuantity < item.quantity) {
        throw new BadRequestError(
          `Insufficient stock for "${product.name}". Only ${product.stockQuantity} available`,
        );
      }
    }

    const price = variant ? variant.price : product.price;
    const unitPrice = Number(price);
    const totalPrice = unitPrice * item.quantity;
    subtotal += totalPrice;

    // A guest explicitly asked for wrap on this line: refuse clearly if it is not allowed
    const wrapped = item.giftWrap === true;
    if (wrapped) assertGiftWrapAllowed(wrapCtx, product);

    orderItems.push({
      productId: item.productId,
      variantId: item.variantId || null,
      quantity: item.quantity,
      unitPrice,
      totalPrice,
      productName: product.name,
      sku: variant ? variant.sku : product.sku,
      variantName,
      variantAttributes,
      giftWrap: wrapped,
      giftWrapFee: feeForLine(wrapCtx, wrapped),
      giftMessage: wrapped ? cleanGiftMessage(item.giftMessage) : null,
    });
  }

  return {
    orderItems,
    subtotal,
    giftWrapTotal: orderItems.reduce((sum, item) => sum + item.giftWrapFee, 0),
  };
};

/** Resolve and price a delivery method (`null` = none, as allowed by the web today). */
export const resolveShippingCost = async (
  shippingMethodId: string | null | undefined,
  subtotal: number,
  options: { log?: boolean } = {},
): Promise<{ shippingMethodId: string | null; shippingCost: number }> => {
  let shippingCost = 0;
  let resolvedId: string | null = null;

  if (shippingMethodId) {
    const shippingMethod = await prisma.shippingMethod.findUnique({
      where: { id: shippingMethodId },
    });

    if (!shippingMethod) {
      throw new BadRequestError("Invalid shipping method");
    }

    if (!shippingMethod.isActive) {
      throw new BadRequestError("Selected shipping method is no longer available");
    }

    // Conditional pricing — must mirror the frontend (useShippingMethods hook):
    //  - subtotal >= freeShippingThreshold → free (0)
    //  - subtotal <  freeShippingThreshold → conditionalCost (fall back to baseCost)
    //  - no threshold set                  → baseCost
    // `subtotal` here is the cart item total (before discount), same basis the
    // frontend uses when it computes the cost it expects.
    const threshold =
      shippingMethod.freeShippingThreshold != null
        ? Number(shippingMethod.freeShippingThreshold)
        : null;
    const conditionalCost =
      shippingMethod.conditionalCost != null ? Number(shippingMethod.conditionalCost) : null;
    const baseCost = Number(shippingMethod.baseCost);

    if (threshold !== null) {
      shippingCost = subtotal >= threshold ? 0 : (conditionalCost ?? baseCost);
    } else {
      shippingCost = baseCost;
    }

    resolvedId = shippingMethod.id;

    // A price quote asks on every cart change; it is not an order, so it stays quiet.
    if (options.log !== false)
      logger.info("Shipping method applied to order", {
        shippingMethodId: resolvedId,
        shippingCost,
        shippingMethodName: shippingMethod.name,
        subtotal,
        threshold,
        conditionalCost,
        baseCost,
      });
  }

  return { shippingMethodId: resolvedId, shippingCost };
};

/** Final totals. Gift wrap is paid by the customer but excluded from promo/threshold basis. */
export const calculateOrderTotals = (args: {
  subtotal: number;
  giftWrapTotal: number;
  shippingCost: number;
  discountAmount: number;
}): { tax: number; calculatedTotal: number } => {
  const tax = 0;
  const calculatedTotal =
    args.subtotal + args.shippingCost + tax - args.discountAmount + args.giftWrapTotal;
  return { tax, calculatedTotal };
};

/** A short display number drawn before the insert, so a collision cannot abort the transaction. */
export const createOrderDisplayNumber = async (tx: Prisma.TransactionClient): Promise<string> => {
  const { code, attempts } = await generateUniqueDisplayNumber(tx);
  if (attempts > 5) {
    // Needing many draws means the code space is filling up — time to lengthen the code (spec 046 §3).
    logger.warn("[OrderNumber] Many collisions drawing an order number", { attempts });
  }
  return code;
};

export type InsertOrderInput = {
  displayNumber: string;
  userId: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  subtotal: number;
  shippingCost: number;
  discountAmount: number;
  tax: number;
  total: number;
  giftWrapTotal: number;
  promoCodeId: string | null;
  shippingMethodId: string | null;
  shippingAddress: string;
  billingAddress: string;
  notes: string | null;
  orderItems: PreparedOrderItem[];
};

/** Insert the order and its lines. The caller's transaction owns stock and payment rows. */
export const insertOrder = (tx: Prisma.TransactionClient, input: InsertOrderInput) =>
  tx.order.create({
    data: {
      displayNumber: input.displayNumber,
      userId: input.userId,
      guestEmail: input.guestEmail,
      guestPhone: input.guestPhone,
      status: input.status,
      paymentMethod: input.paymentMethod,
      paymentStatus: "PENDING",
      subtotal: input.subtotal,
      shippingCost: input.shippingCost,
      discountAmount: input.discountAmount,
      taxAmount: input.tax,
      total: input.total,
      giftWrapTotal: input.giftWrapTotal,
      promoCodeId: input.promoCodeId ?? null,
      shippingMethodId: input.shippingMethodId ?? null,
      shippingAddress: input.shippingAddress,
      billingAddress: input.billingAddress,
      notes: input.notes ?? null,
      items: {
        create: input.orderItems.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          productName: item.productName,
          sku: item.sku,
          variantName: item.variantName,
          variantAttributes: item.variantAttributes as Prisma.InputJsonValue,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          giftWrap: item.giftWrap,
          giftWrapFee: item.giftWrapFee,
          giftMessage: item.giftMessage,
        })),
      },
    },
    include: ORDER_CREATE_INCLUDE,
  });

/** Atomic stock decrements: a zero-row update rolls the whole transaction back. */
export const decrementOrderStock = async (
  tx: Prisma.TransactionClient,
  orderItems: PreparedOrderItem[],
): Promise<void> => {
  for (const item of orderItems) {
    if (item.variantId) {
      const result = await tx.productVariant.updateMany({
        where: {
          id: item.variantId,
          stockQuantity: {
            gte: item.quantity, // Only update if stock is sufficient
          },
        },
        data: {
          stockQuantity: {
            decrement: item.quantity,
          },
        },
      });

      if (result.count === 0) {
        throw new BadRequestError(
          `Insufficient stock for "${item.productName}". Another order was placed simultaneously. Please try again.`,
        );
      }
    } else {
      const result = await tx.product.updateMany({
        where: {
          id: item.productId,
          stockQuantity: {
            gte: item.quantity,
          },
        },
        data: {
          stockQuantity: {
            decrement: item.quantity,
          },
        },
      });

      if (result.count === 0) {
        throw new BadRequestError(
          `Insufficient stock for "${item.productName}". Another order was placed simultaneously. Please try again.`,
        );
      }
    }
  }
};

/** Spec 053 §5: link the claim inside the order transaction. */
export const linkIdempotencyClaim = async (
  tx: Prisma.TransactionClient,
  claimId: string,
  orderId: string,
): Promise<void> => {
  await tx.idempotencyKey.update({
    where: { id: claimId },
    data: { orderId },
  });
};

/**
 * Manual order line type (spec 054 §4.3): includes optional admin unitPrice override.
 * When unitPrice is provided and differs from catalogue, we snapshot the catalogue
 * price in `listUnitPrice` on the OrderItem.
 */
export type ManualOrderItemInput = {
  productId: string;
  variantId?: string | null | undefined;
  quantity: number;
  unitPrice?: number | undefined;
  giftWrap?: boolean | undefined;
  giftMessage?: string | null | undefined;
};

/**
 * Prepare manual order items with staff price override support (spec 054 §4.3, decision 3).
 * Prices start from catalogue; if admin provides unitPrice (and is admin), use it
 * and keep the catalogue price in listUnitPrice.
 * Only admins may override prices — moderators get 403 if they send unitPrice.
 */
export const prepareManualOrderItems = async (
  items: ManualOrderItemInput[],
  wrapCtx: GiftWrapContext,
  isAdmin: boolean,
): Promise<{
  orderItems: PreparedOrderItem[];
  subtotal: number;
  giftWrapTotal: number;
  /** What sales and quantity deals took off the lines they priced (inside `subtotal`; spec 057) */
  autoDiscountAmount: number;
  autoDiscountName: string | null;
  /** The spend-and-save deal the goods earn, if any. The caller decides whether it beats a manual discount. */
  spend: SpendDealResult | null;
}> => {
  // Every line is checked in this loop; the lines staff did not price by hand are priced together after it,
  // because a quantity deal counts units across lines (spec 057 §5.2, §9).
  type Checked = {
    base: Omit<PreparedOrderItem, "unitPrice" | "totalPrice" | "listUnitPrice">;
    cataloguePrice: number;
    override: number | undefined;
    line: BasketLine;
  };
  const checked: Checked[] = [];

  for (const item of items) {
    const product = await prisma.product.findUnique({
      where: { id: item.productId },
      // `brandId` is hidden by the client's global omit; a brand deal needs it to price the line.
      omit: { brandId: false },
      include: { variants: true, categories: { select: { categoryId: true } } },
    });

    // Staff may sell a product hidden from the storefront (in-store sale, spec 051 decision
    // 2026-12-01). Web orders still reject inactive products in `prepareCatalogueItems`.
    if (!product) {
      throw new BadRequestError("Product not available");
    }

    let variant = null;
    let variantName = null;
    let variantAttributes: Record<string, string> | null = null;
    let cataloguePrice: number;

    if (item.variantId) {
      variant = await prisma.productVariant.findUnique({
        where: { id: item.variantId },
      });

      // Inactive variants are selectable by staff too (the product may be hidden, not gone).
      if (!variant || variant.productId !== product.id) {
        throw new BadRequestError(`Variant for ${product.name} is not available`);
      }

      if (variant.stockQuantity < item.quantity) {
        throw new BadRequestError(
          `Insufficient stock for "${product.name} - ${variant.name}". Only ${variant.stockQuantity} available`,
        );
      }

      variantName = variant.name;
      try {
        variantAttributes =
          typeof variant.attributes === "string"
            ? (JSON.parse(variant.attributes) as Record<string, string>)
            : variant.attributes;
      } catch {
        variantAttributes = null;
      }
      cataloguePrice = Number(variant.price);
    } else {
      // Staff can see every variant, so any variant means a choice is required (inactive included).
      if (product.variants.length > 0) {
        throw variantRequiredError(product, ORDER_OPTION_ADVICE);
      }
      if (product.stockQuantity < item.quantity) {
        throw new BadRequestError(
          `Insufficient stock for "${product.name}". Only ${product.stockQuantity} available`,
        );
      }
      cataloguePrice = Number(product.price);
    }

    // Admin may override unitPrice via checkbox; moderators cannot (decision 3)
    if (item.unitPrice !== undefined) {
      if (!isAdmin) {
        throw new BadRequestError("Only admins may override line prices");
      }
      if (item.unitPrice < 0 || item.unitPrice > 99999999.99) {
        throw new BadRequestError("Unit price must be between 0 and 99999999.99");
      }
    }

    const wrapped = item.giftWrap === true;
    if (wrapped) assertGiftWrapAllowed(wrapCtx, product);

    checked.push({
      base: {
        productId: item.productId,
        variantId: item.variantId || null,
        quantity: item.quantity,
        productName: product.name,
        sku: variant ? variant.sku : product.sku,
        variantName,
        variantAttributes,
        giftWrap: wrapped,
        giftWrapFee: feeForLine(wrapCtx, wrapped),
        giftMessage: wrapped ? cleanGiftMessage(item.giftMessage) : null,
      },
      cataloguePrice,
      override: item.unitPrice,
      line: {
        key: String(checked.length),
        product: toPricableProduct(product),
        variantId: item.variantId || null,
        regularUnitPrice: cataloguePrice,
        quantity: item.quantity,
      },
    });
  }

  // Catalogue prices are prefilled with the live item deals (spec 057 §9). A line staff priced by hand keeps its
  // price and is left out of the deals: it neither counts toward a quantity deal nor toward spend and save.
  const basket = await priceBasket(
    checked.filter((entry) => entry.override === undefined).map((entry) => entry.line),
    await loadDealContext(),
  );
  const pricedByKey = new Map(basket.lines.map((priced) => [priced.key, priced]));

  const orderItems: PreparedOrderItem[] = [];
  let subtotal = 0;
  for (const entry of checked) {
    const priced = pricedByKey.get(entry.line.key);
    // What the system would charge: the deal price, or the catalogue price when no deal applies.
    const prefilled = priced ? priced.unitPrice : entry.cataloguePrice;
    const finalUnitPrice = entry.override ?? prefilled;
    // `listUnitPrice` is what the screen showed before staff changed it (staff-only).
    const listUnitPrice =
      entry.override !== undefined && Math.abs(finalUnitPrice - prefilled) > 0.005
        ? prefilled
        : null;

    const totalPrice = finalUnitPrice * entry.base.quantity;
    subtotal += totalPrice;
    orderItems.push({
      ...entry.base,
      unitPrice: finalUnitPrice,
      totalPrice,
      listUnitPrice,
      ...(priced
        ? {
            regularUnitPrice: priced.regularUnitPrice,
            dealType: priced.dealType,
            dealName: priced.dealName,
          }
        : {}),
    });
  }

  return {
    orderItems,
    subtotal,
    giftWrapTotal: orderItems.reduce((sum, item) => sum + item.giftWrapFee, 0),
    autoDiscountAmount: basket.autoDiscountAmount,
    autoDiscountName: basket.autoDiscountName,
    spend: basket.spend.applied,
  };
};

/** Extended insert for manual orders (spec 054 §4.2): source, channel, staff, listShippingCost, discountReason. */
export type ManualInsertOrderInput = InsertOrderInput & {
  source: OrderSource;
  channel?: OrderChannel | null;
  createdByStaffId?: string | null;
  listShippingCost?: number | null;
  discountReason?: string | null;
  /** Spec 057: what item deals took off (inside the subtotal) and the spend-and-save deal whose saving is in `discountAmount` */
  autoDiscountAmount?: number;
  autoDiscountName?: string | null;
  spendDealName?: string | null;
  /** COD and bank transfer *not yet received* start PENDING; a received manual transfer is PAID (spec 054 §4.4). */
  paymentStatus?: PaymentStatus;
  orderItems: PreparedOrderItem[];
};

/** Insert manual order with all extra fields. */
export const insertManualOrder = (tx: Prisma.TransactionClient, input: ManualInsertOrderInput) =>
  tx.order.create({
    data: {
      displayNumber: input.displayNumber,
      userId: input.userId,
      guestEmail: input.guestEmail,
      guestPhone: input.guestPhone,
      source: input.source,
      channel: input.channel ?? null,
      createdByStaffId: input.createdByStaffId ?? null,
      status: input.status,
      paymentMethod: input.paymentMethod,
      paymentStatus: input.paymentStatus ?? "PENDING",
      subtotal: input.subtotal,
      shippingCost: input.shippingCost,
      listShippingCost: input.listShippingCost ?? null,
      discountAmount: input.discountAmount,
      discountReason: input.discountReason ?? null,
      autoDiscountAmount: input.autoDiscountAmount ?? 0,
      autoDiscountName: input.autoDiscountName ?? null,
      spendDealName: input.spendDealName ?? null,
      taxAmount: input.tax,
      total: input.total,
      giftWrapTotal: input.giftWrapTotal,
      promoCodeId: input.promoCodeId ?? null,
      shippingMethodId: input.shippingMethodId ?? null,
      shippingAddress: input.shippingAddress,
      billingAddress: input.billingAddress,
      notes: input.notes ?? null,
      items: {
        create: input.orderItems.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          productName: item.productName,
          sku: item.sku,
          variantName: item.variantName,
          variantAttributes: item.variantAttributes as Prisma.InputJsonValue,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          listUnitPrice: item.listUnitPrice ?? null,
          regularUnitPrice: item.regularUnitPrice ?? null,
          dealType: item.dealType ?? null,
          dealName: item.dealName ?? null,
          kitId: item.kitId ?? null,
          kitName: item.kitName ?? null,
          kitGroupId: item.kitGroupId ?? null,
          kitQuantity: item.kitQuantity ?? null,
          giftWrap: item.giftWrap,
          giftWrapFee: item.giftWrapFee,
          giftMessage: item.giftMessage,
        })),
      },
    },
    include: ORDER_CREATE_INCLUDE,
  });
