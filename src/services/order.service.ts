import { prisma } from "@config/database.js";
import { restockOrderItems } from "@services/order-stock.service.js";
import { BadRequestError, NotFoundError, ForbiddenError, ConflictError } from "@utils/errors.js";
import type { OrderStatus, Prisma, Shipment } from "@prisma/client";
import { saveShipment, toPublicShipment } from "@services/courier/courier.service.js";
import { scheduleReviewInvite } from "@services/review-invite.service.js";
import type { PublicShipment } from "@services/courier/courier.types.js";
import type {
  CreateOrderData,
  UpdateOrderStatusData,
  UpsertShipmentData,
  UpdateOrderPaymentStatusData,
  CancelOrderData,
  OrderQueryData,
} from "@validators/order.validator.js";
import {
  sendOrderReceiptEmail,
  sendAdminOrderNotification,
  sendOrderDeliveredEmail,
  sendOrderShippedEmail,
} from "./email.service.js";
import { variantRequiredError } from "./variant-selection.js";
import { buildOrderReceiptData } from "./order-email.service.js";
import logger from "@utils/logger.js";
import { generateUniqueDisplayNumber, normalizeDisplayNumber } from "@utils/order-number.js";
import { cleanGiftMessage, WRAP_TODO_ORDER_STATUSES, wrapTodoItemWhere } from "@utils/gift-wrap.js";
import {
  assertGiftWrapAllowed,
  emailGiftWrap,
  feeForLine,
  getGiftWrapContext,
  isWrapStillAllowed,
} from "@services/gift-wrap.service.js";
import { cloudinary } from "@config/cloudinary.js";
import { verifyReceiptToken } from "./receipt-token.service.js";
import { markXPayWork } from "@utils/xpay-work.js";
import { loadDealContext, priceBasket, toPricableProduct } from "@services/basket.service.js";
import {
  assertKitsOrderable,
  buildKitOrderLines,
  kitsTotal,
  parseChoices,
  resolveKits,
  type KitRequest,
} from "@services/kit-basket.service.js";
import type { BasketLine } from "@services/basket-pricing.js";
import {
  sendOrderPendingVerificationEmail,
  sendAdminPaymentReceiptEmail,
} from "./email.service.js";

// ============================================
// ORDER SERVICES
// ============================================

/**
 * Payment fields that are safe to expose alongside an order (spec 023/039).
 *
 * The customer's orders page and the admin orders table both render the
 * rejection reason, the account the transfer was sent to and when it was paid.
 * Without this relation `order.payment` is always `undefined`, so every one of
 * those fields silently fell back to "—"/no reason and the rejection reason
 * never appeared in either UI (spec 039 · TC-027/TC-038/TC-039).
 *
 * `receiptPublicId` stays server-side on purpose — receipts are only served
 * through the signed thumbnail endpoint.
 */
const ORDER_PAYMENT_SELECT: Prisma.PaymentSelect = {
  id: true,
  accountUsed: true,
  paymentStatus: true,
  rejectedReason: true,
  verifiedAt: true,
  paidAt: true,
};

/**
 * Create order from user's cart (authenticated) or request body (guest)
 */

const ORDER_OPTION_ADVICE = "Remove it from your cart, then add it again with the size or colour.";

/**
 * Addresses are stored as a JSON *string* by `createOrder`, but a row written some other way (fixtures, scripts)
 * can hold a JSON object. Accept both, so one such row cannot make an entire order list answer 500.
 */
const parseAddress = (value: unknown): unknown =>
  typeof value === "string" ? JSON.parse(value) : value;

/** Spec 055 §5: load only the current (newest) shipment for an order answer. */
const CURRENT_SHIPMENT_INCLUDE = {
  shipments: { orderBy: { createdAt: "desc" }, take: 1 },
} satisfies Prisma.OrderInclude;

/**
 * Spec 055 §5: replace the raw `shipments` relation with the one safe public `shipment` object,
 * and drop the internal email marker from every answer (including staff answers).
 */
type WithShipment<T> = Omit<T, "shipments" | "shippedEmailSentAt"> & {
  shipment: PublicShipment | null;
};

const withPublicShipment = <T extends Record<string, unknown>>(order: T): WithShipment<T> => {
  const shaped: Record<string, unknown> = { ...order };
  const shipments = shaped.shipments as Shipment[] | undefined;
  delete shaped.shipments;
  delete shaped.shippedEmailSentAt;
  shaped.shipment = toPublicShipment(shipments?.[0] ?? null);
  return shaped as WithShipment<T>;
};

/** Spec 053 §5: the same shape on an original response and an idempotent replay. */
const ORDER_CREATE_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phoneNumber: true,
} satisfies Prisma.UserSelect;

const ORDER_CREATE_INCLUDE = {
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

const shapeCreatedOrder = (
  order: Prisma.OrderGetPayload<{ include: typeof ORDER_CREATE_INCLUDE }>,
) => ({
  ...order,
  shippingAddress: parseAddress(order.shippingAddress),
  billingAddress: parseAddress(order.billingAddress),
});

/** Reload an order in exactly the shape `createOrder` returned, for a replay. */
export const loadCreatedOrder = async (orderId: string) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: ORDER_CREATE_INCLUDE,
  });
  if (!order) throw new NotFoundError("Order not found");
  return shapeCreatedOrder(order);
};

/**
 * Spec 054 §4.6 — customer-facing order answers must not reveal how the shop entered an order or
 * what its prices were before a staff override. `source`, `channel`, `createdByStaffId`,
 * `listShippingCost`, `discountReason` and each line's `listUnitPrice` are staff-only.
 */
const STAFF_ONLY_ORDER_FIELDS = [
  "source",
  "channel",
  // Spec 055 §6 — an internal email idempotency marker, not an order field.
  "shippedEmailSentAt",
  "createdByStaffId",
  "createdByStaff",
  "listShippingCost",
  "discountReason",
] as const;

const toCustomerOrder = <T extends Record<string, unknown>>(order: T): T => {
  const copy: Record<string, unknown> = { ...order };
  for (const field of STAFF_ONLY_ORDER_FIELDS) delete copy[field];
  if (Array.isArray(copy.items)) {
    copy.items = (copy.items as Array<Record<string, unknown>>).map((item) => {
      const line = { ...item };
      delete line.listUnitPrice;
      return line;
    });
  }
  return copy as T;
};

export const createOrder = async (
  data: CreateOrderData,
  userId?: string,
  options: { idempotencyClaimId?: string } = {},
) => {
  const isGuest = !userId;

  // Validate guest-specific requirements
  if (isGuest) {
    if ((!data.items || data.items.length === 0) && (!data.kits || data.kits.length === 0)) {
      throw new BadRequestError("Cart items are required for guest orders");
    }
    if (!data.guestEmail || !data.guestPhone || !data.guestFullName) {
      throw new BadRequestError("Guest contact information (email, phone, full name) is required");
    }
  }

  const orderItems: Array<{
    productId: string;
    variantId: string | null;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    regularUnitPrice: number;
    dealType: string | null;
    dealName: string | null;
    productName: string;
    sku: string;
    variantName: string | null;
    variantAttributes: Record<string, string> | null;
    giftWrap: boolean;
    giftWrapFee: number;
    giftMessage: string | null;
    // Kit parts only (spec 057 §6)
    kitId?: string;
    kitName?: string;
    kitGroupId?: string;
    kitQuantity?: number;
  }> = [];
  let subtotal = 0;
  // Automatic discounts from sales and quantity deals (spec 057 §5.1, §5.2)
  let autoDiscountAmount = 0;
  let autoDiscountName: string | null = null;
  // Gift wrap (spec 047): the switch and the fee come from the server's settings, never from the request
  const wrapCtx = await getGiftWrapContext();
  let cartId: string | null = null;

  // Each line is checked in its loop below, then every line is priced together after the loops: a quantity deal
  // counts units across lines (spec 057 §5.2), so no line's price is known until all of them are.
  type LineBase = Omit<
    (typeof orderItems)[number],
    "unitPrice" | "totalPrice" | "regularUnitPrice" | "dealType" | "dealName"
  >;
  const pending: Array<{ line: BasketLine; item: LineBase }> = [];
  // Kits asked for: from the request for a guest, from the cart for a customer (spec 057 §6)
  let kitRequests: KitRequest[];

  if (isGuest) {
    // Guest flow: validate items from request body
    kitRequests = data.kits ?? [];
    for (const item of data.items ?? []) {
      const product = await prisma.product.findUnique({
        where: { id: item.productId },
        // `brandId` is hidden by the client's global omit; a brand sale needs it to price the line.
        omit: { brandId: false },
        include: {
          variants: true,
          categories: { select: { categoryId: true } },
        },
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

      const regularPrice = Number(variant ? variant.price : product.price);

      // A guest explicitly asked for wrap on this line: refuse clearly if it is not allowed
      const wrapped = item.giftWrap === true;
      if (wrapped) assertGiftWrapAllowed(wrapCtx, product);

      pending.push({
        line: {
          key: String(pending.length),
          product: toPricableProduct(product),
          variantId: item.variantId || null,
          regularUnitPrice: regularPrice,
          quantity: item.quantity,
        },
        item: {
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
      });
    }
  } else {
    // Authenticated flow: get items from user's cart
    const cart = await prisma.cart.findUnique({
      where: { userId },
      include: {
        kits: true,
        items: {
          include: {
            product: {
              // `brandId` is hidden by the client's global omit; a brand sale needs it to price the line.
              omit: { brandId: false },
              include: {
                variants: { where: { isActive: true }, select: { id: true } },
                categories: { select: { categoryId: true } },
              },
            },
          },
        },
      },
    });

    if (!cart || (cart.items.length === 0 && cart.kits.length === 0)) {
      throw new BadRequestError("Cart is empty");
    }

    cartId = cart.id;
    kitRequests = cart.kits.map((entry) => ({
      kitId: entry.kitId,
      quantity: entry.quantity,
      choices: parseChoices(entry.choices),
    }));

    // Validate stock availability and calculate totals
    for (const item of cart.items) {
      // Check if product is active
      if (!item.product.isActive) {
        throw new BadRequestError(`Product "${item.product.name}" is no longer available`);
      }

      // Get variant if variantId exists
      let variant = null;
      let variantName = null;
      let variantAttributes: Record<string, string> | null = null;

      if (item.variantId) {
        variant = await prisma.productVariant.findUnique({
          where: { id: item.variantId },
        });

        if (!variant) {
          throw new NotFoundError("Product variant not found");
        }
        // Checked when the line was added; repeated because the price comes from it.
        if (variant.productId !== item.productId) {
          throw new BadRequestError(`Variant for ${item.product.name} is not available`);
        }
        if (!variant.isActive) {
          throw new BadRequestError(`Variant "${variant.name}" is no longer available`);
        }
        if (variant.stockQuantity < item.quantity) {
          throw new BadRequestError(
            `Insufficient stock for "${item.product.name} - ${variant.name}". Only ${variant.stockQuantity} available`,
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
        // A cart saved before the product got options, or before this rule.
        if (item.product.variants.length > 0) {
          throw variantRequiredError(item.product, ORDER_OPTION_ADVICE);
        }
        if (item.product.stockQuantity < item.quantity) {
          throw new BadRequestError(
            `Insufficient stock for "${item.product.name}". Only ${item.product.stockQuantity} available`,
          );
        }
      }

      // Use current price (price at time of order); the live deals are applied once every line is known
      const regularPrice = Number(variant ? variant.price : item.product.price);

      // A choice stored in the cart only counts while the feature is on and the product allows it
      const wrapped = isWrapStillAllowed(wrapCtx, item.product, item.giftWrap);

      pending.push({
        line: {
          key: String(pending.length),
          product: toPricableProduct(item.product),
          variantId: item.variantId,
          regularUnitPrice: regularPrice,
          quantity: item.quantity,
        },
        item: {
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          productName: item.product.name,
          sku: variant ? variant.sku : item.product.sku,
          variantName,
          variantAttributes,
          giftWrap: wrapped,
          giftWrapFee: feeForLine(wrapCtx, wrapped),
          giftMessage: wrapped ? cleanGiftMessage(item.giftMessage) : null,
        },
      });
    }
  }

  // Use billing address same as shipping if specified
  const billingAddress =
    data.sameAsShipping || !data.billingAddress ? data.shippingAddress : data.billingAddress;

  // Price the whole basket (spec 057 §5): sales and quantity deals per line, then spend and save and the promo
  // code on the full-price goods only. Only the bigger of the two savings applies, and a code that loses is not
  // used (so it is not counted as used either).
  // Kits (spec 057 §6): every kit must be live, with its choices made and the stock covering it, or the order is
  // refused. A kit is never full price: it adds to the goods total but is left out of spend and save and of a code.
  const resolvedKits = await resolveKits(kitRequests);
  assertKitsOrderable(resolvedKits);
  const basket = await priceBasket(
    pending.map((entry) => entry.line),
    await loadDealContext(),
    { promoCode: data.promoCode, userId, kitsTotal: kitsTotal(resolvedKits) },
  );
  basket.lines.forEach((priced, index) => {
    orderItems.push({
      ...pending[index]!.item,
      unitPrice: priced.unitPrice,
      totalPrice: priced.lineTotal,
      regularUnitPrice: priced.regularUnitPrice,
      dealType: priced.dealType,
      dealName: priced.dealName,
    });
  });
  // One line per kit part, sharing a group id; `totalPrice` is the part's share of the kit price (it adds up exactly).
  for (const line of buildKitOrderLines(resolvedKits)) orderItems.push(line);
  subtotal = basket.subtotal;
  autoDiscountAmount = basket.autoDiscountAmount;
  autoDiscountName = basket.autoDiscountName;

  if (basket.promo.status === "invalid") {
    throw new BadRequestError(basket.promo.message || "Invalid promo code");
  }
  const discountAmount = basket.discountAmount;
  const promoCodeId: string | null = basket.promoCodeId;
  const spendDealName: string | null = basket.spendDealName;

  if (basket.promo.status === "applied") {
    logger.info("Promo code applied to order", {
      code: data.promoCode,
      discountAmount,
      subtotal,
      userId,
    });
  } else if (basket.promo.status === "beaten") {
    logger.info("Promo code not used: spend and save saves at least as much", {
      code: data.promoCode,
      wouldSave: basket.promo.wouldSave,
      spendDealName,
      userId,
    });
  }

  // Validate and get shipping cost from shipping method
  let shippingCost = 0;
  let shippingMethodId: string | null = null;

  if (data.shippingMethodId) {
    const shippingMethod = await prisma.shippingMethod.findUnique({
      where: { id: data.shippingMethodId },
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

    shippingMethodId = shippingMethod.id;

    logger.info("Shipping method applied to order", {
      shippingMethodId,
      shippingCost,
      shippingMethodName: shippingMethod.name,
      subtotal,
      threshold,
      conditionalCost,
      baseCost,
    });
  }

  // Bank transfer: verify receipt token and confirm the Cloudinary asset exists
  // (Spec 023 — receipt is mandatory before order placement)
  let receiptPublicId: string | null = null;
  if (data.paymentMethod === "BANK_TRANSFER") {
    receiptPublicId = verifyReceiptToken(data.receiptToken!); // throws BadRequestError on bad signature

    try {
      const asset = (await cloudinary.api.resource(receiptPublicId, {
        type: "authenticated",
      })) as { public_id?: string } | undefined;
      if (!asset || !asset.public_id) {
        throw new Error("Asset not found");
      }
    } catch {
      logger.warn("Receipt asset missing at order creation", {
        receiptPublicId,
      });
      throw new BadRequestError("Receipt token invalid or expired — please re-upload your receipt");
    }
  }

  // Calculate final total. Gift wrap is its own amount: it is part of what the customer pays, but the promo discount
  // and the free-delivery threshold above were worked out on goods only (owner decision, spec 047).
  const tax = 0;
  const giftWrapTotal = orderItems.reduce((sum, item) => sum + item.giftWrapFee, 0);
  const calculatedTotal = subtotal + shippingCost + tax - discountAmount + giftWrapTotal;

  // Verify expected total if provided (price mismatch detection)
  if (data.expectedTotal !== undefined) {
    const difference = Math.abs(calculatedTotal - data.expectedTotal);

    if (difference > 0.01) {
      logger.warn("Order total mismatch detected", {
        expectedTotal: data.expectedTotal,
        calculatedTotal,
        difference,
        subtotal,
        discountAmount,
        userId,
      });

      throw new BadRequestError("Price mismatch detected. Please refresh your cart and try again.");
    }
  }

  // Create order in transaction
  const order = await prisma.$transaction(async (tx) => {
    // Handle optional account creation for guests
    let newUserId = userId;

    if (isGuest && data.createAccount && data.password) {
      // Check if email already exists
      const existingUser = await tx.user.findUnique({
        where: { email: data.guestEmail! },
      });

      if (existingUser) {
        throw new BadRequestError("Email already registered. Please login instead.");
      }

      // Hash password
      const bcrypt = await import("bcryptjs");
      const hashedPassword = await bcrypt.hash(data.password, 10);

      // Create new user
      const newUser = await tx.user.create({
        data: {
          email: data.guestEmail!,
          password: hashedPassword,
          fullName: data.guestFullName!,
          phoneNumber: data.guestPhone ?? null,
          emailVerified: false,
        },
      });

      newUserId = newUser.id;
      logger.info(`New user account created during checkout: ${newUser.id}`);
    }

    // Short customer-facing number "IBD-QK418" (spec 046). Drawn here, before the insert, because a unique-violation
    // inside a Postgres transaction would abort it; the unique index still guarantees no two orders share a code.
    const { code: displayNumber, attempts: displayNumberAttempts } =
      await generateUniqueDisplayNumber(tx);
    if (displayNumberAttempts > 5) {
      // Needing many draws means the code space is filling up — time to lengthen the code (spec 046 §3).
      logger.warn("[OrderNumber] Many collisions drawing an order number", {
        attempts: displayNumberAttempts,
      });
    }

    // Create order - COD orders are auto-confirmed, others pending
    const newOrder = await tx.order.create({
      data: {
        displayNumber,
        userId: newUserId ?? null,
        guestEmail: isGuest && !data.createAccount ? (data.guestEmail ?? null) : null,
        guestPhone: isGuest && !data.createAccount ? (data.guestPhone ?? null) : null,
        status: data.paymentMethod === "COD" ? "CONFIRMED" : "PENDING",
        paymentMethod: data.paymentMethod,
        paymentStatus: "PENDING",
        subtotal,
        shippingCost,
        discountAmount,
        autoDiscountAmount,
        autoDiscountName,
        spendDealName,
        taxAmount: tax,
        total: calculatedTotal,
        giftWrapTotal,
        promoCodeId: promoCodeId ?? null,
        shippingMethodId: shippingMethodId ?? null,
        shippingAddress: JSON.stringify(data.shippingAddress),
        billingAddress: JSON.stringify(billingAddress),
        notes: data.notes ?? null,
        items: {
          create: orderItems.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            productName: item.productName,
            sku: item.sku,
            variantName: item.variantName,
            variantAttributes: item.variantAttributes as Prisma.InputJsonValue,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalPrice: item.totalPrice,
            regularUnitPrice: item.regularUnitPrice,
            dealType: item.dealType,
            dealName: item.dealName,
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

    // Spec 053 §5: mark the claim inside the order transaction. If anything below
    // fails, the rollback removes both the order and this link, so a claim never
    // points at an order that was not saved.
    if (options.idempotencyClaimId) {
      await tx.idempotencyKey.update({
        where: { id: options.idempotencyClaimId },
        data: { orderId: newOrder.id },
      });
    }

    // Reduce stock for each item atomically (prevents race conditions)
    for (const item of orderItems) {
      if (item.variantId) {
        // Atomic decrement with stock check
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

        // If no rows were updated, stock is insufficient
        if (result.count === 0) {
          throw new BadRequestError(
            `Insufficient stock for "${item.productName}". Another order was placed simultaneously. Please try again.`,
          );
        }
      } else {
        // Atomic decrement for products without variants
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

    // Clear cart for authenticated users
    if (!isGuest && cartId) {
      await tx.cartItem.deleteMany({
        where: { cartId },
      });
      await tx.cartKit.deleteMany({
        where: { cartId },
      });
    }

    // Increment promo code usage count
    if (promoCodeId) {
      await tx.promoCode.update({
        where: { id: promoCodeId },
        data: {
          usageCount: {
            increment: 1,
          },
        },
      });

      logger.info("Promo code usage incremented", {
        promoCodeId,
        orderId: newOrder.id,
      });
    }

    // Create Payment record for bank transfer orders (Spec 023)
    // Receipt is uploaded before placement; admin verification moves it PENDING → PAID/FAILED
    if (data.paymentMethod === "BANK_TRANSFER" && receiptPublicId) {
      await tx.payment.create({
        data: {
          orderId: newOrder.id,
          paymentMethod: "BANK_TRANSFER",
          paymentStatus: "PENDING",
          amount: calculatedTotal,
          accountUsed: data.paymentAccountSelected ?? null,
          receiptPublicId,
        },
      });
    }

    // Create the Payment row for online (XPay) orders (Spec 041 §5.1).
    //
    // This must exist *before* the customer can click Pay Now: the intent endpoint
    // updates it (PI id, amount sent, attempt count, in-flight lock) and every
    // XPayPaymentAttempt references it. All xpay* fields stay null here — no
    // PaymentIntent exists yet, and creating one is a deliberate, user-triggered
    // action, never a side-effect of placing the order.
    if (data.paymentMethod === "XPAY_ONLINE") {
      // Stock is held for this order until it is paid or the abandoned-order sweep closes it.
      markXPayWork();
      await tx.payment.create({
        data: {
          orderId: newOrder.id,
          paymentMethod: "XPAY_ONLINE",
          paymentStatus: "PENDING",
          amount: calculatedTotal,
        },
      });
    }

    // Clear the identity's draft — it has just become an order.
    //
    // Without this the draft survives order placement, and the abandoned-cart job
    // emails the customer 6h later about a checkout they already completed (the
    // only other removal paths are expiry and replacement by a newer draft).
    // Spec 040 §5. Runs inside the same transaction so a rolled-back order leaves
    // the draft intact.
    const draftIdentities: Prisma.DraftOrderWhereInput[] = [];
    if (newUserId) draftIdentities.push({ userId: newUserId });
    if (data.guestEmail) draftIdentities.push({ guestEmail: data.guestEmail });

    if (draftIdentities.length > 0) {
      const cleared = await tx.draftOrder.deleteMany({
        where: { OR: draftIdentities },
      });
      if (cleared.count > 0) {
        logger.info("[DraftOrder] Draft cleared after order placement", {
          orderId: newOrder.id,
          draftsCleared: cleared.count,
        });
      }
    }

    return newOrder;
  });

  // Bank transfer: move receipt out of tmp/ so the cleanup job can't claim it,
  // then notify customer + admin (best-effort — failures never block the order)
  if (data.paymentMethod === "BANK_TRANSFER" && receiptPublicId) {
    try {
      const finalPublicId = `payment-receipts/${order.id}/receipt`;
      await cloudinary.uploader.rename(receiptPublicId, finalPublicId, {
        type: "authenticated",
        invalidate: true,
      });
      await prisma.payment.update({
        where: { orderId: order.id },
        data: { receiptPublicId: finalPublicId },
      });
    } catch {
      // Retry once — if it still fails the receipt stays in tmp/ but remains
      // attached to the order (cleanup cross-checks Payment before deleting)
      try {
        await cloudinary.uploader.rename(receiptPublicId, `payment-receipts/${order.id}/receipt`, {
          type: "authenticated",
          invalidate: true,
        });
        await prisma.payment.update({
          where: { orderId: order.id },
          data: { receiptPublicId: `payment-receipts/${order.id}/receipt` },
        });
      } catch (retryError) {
        logger.error("Receipt rename failed after retry — receipt remains in tmp/", {
          orderId: order.id,
          receiptPublicId,
          error: retryError,
        });
      }
    }

    try {
      const customerEmail = order.user?.email || data.guestEmail!;
      const customerName = order.user?.fullName || data.guestFullName!;
      const payment = await prisma.payment.findUnique({
        where: { orderId: order.id },
      });

      // Map Prisma items to the plain-number shape the email templates expect
      const emailOrder = {
        ...order,
        items: order.items.map((item) => ({
          productName: item.productName,
          variantName: item.variantName,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          totalPrice: Number(item.totalPrice),
          giftWrap: emailGiftWrap(item),
        })),
      };

      await sendOrderPendingVerificationEmail(emailOrder, payment, {
        customerEmail,
        customerName,
        accountUsed: data.paymentAccountSelected ?? null,
      });
      await sendAdminPaymentReceiptEmail(emailOrder, payment, {
        customerName,
        customerEmail,
        accountUsed: data.paymentAccountSelected ?? null,
      });
      logger.info("Bank transfer pending-verification emails sent", {
        orderId: order.id,
      });
    } catch (emailError) {
      logger.error(`Failed to send bank transfer emails for order ${order.id}:`, emailError);
    }
  }

  // Send order confirmation email (don't block order creation if email fails)
  // NOTE: two payment methods deliberately get NO checkout-time confirmation:
  //
  //  · BANK_TRANSFER — the customer gets the "Pending Verification" email above,
  //    and the full confirmation (customer receipt + admin order notification) is
  //    sent by the admin approval flow (payment.service verifyPayment) instead.
  //  · XPAY_ONLINE — nothing has been paid yet at this point, and §10 makes the
  //    receipt a consequence of "payment succeeded (verified webhook)". Sending it
  //    here announced an unconfirmed order as confirmed. The XPay success
  //    transition (`applySucceededIntent`) sends it instead — the backend mirror of
  //    the frontend honesty fix, where no success surface appears before a success.
  if (data.paymentMethod !== "BANK_TRANSFER" && data.paymentMethod !== "XPAY_ONLINE") {
    try {
      const customerEmail = order.user?.email || data.guestEmail!;
      const customerName = order.user?.fullName || data.guestFullName!;

      // Built by the shared mapper (order-email.service.ts) so this receipt and the
      // one the XPay success path sends cannot drift into different shapes.
      const orderEmailData = buildOrderReceiptData(order, { customerEmail, customerName });

      // Send customer confirmation email
      await sendOrderReceiptEmail(customerEmail, orderEmailData);
      logger.info(`Order confirmation email sent to customer for order ${order.id}`);

      // Send admin notification email
      await sendAdminOrderNotification(orderEmailData);
      logger.info(`Admin notification email sent for order ${order.id}`);
    } catch (emailError) {
      // Log email error but don't fail the order creation
      logger.error(`Failed to send order emails for order ${order.id}:`, emailError);
    }
  }

  // Parse addresses back to objects for response
  return shapeCreatedOrder(order);
};

/**
 * Get user's orders
 */
export const getUserOrders = async (userId: string, query: OrderQueryData) => {
  const { page = 1, limit = 10, status, sortBy = "createdAt", sortOrder = "desc" } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.OrderWhereInput = { userId };

  if (status) {
    where.status = status;
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: {
        ...CURRENT_SHIPMENT_INCLUDE,
        payment: { select: ORDER_PAYMENT_SELECT },
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                images: {
                  take: 1,
                  orderBy: { displayOrder: "asc" },
                },
              },
            },
          },
        },
      },
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limitNum,
    }),
    prisma.order.count({ where }),
  ]);

  // Parse addresses; a customer never sees staff-only manual-order fields (spec 054 §4.6).
  const ordersWithParsedAddresses = orders.map((order) =>
    withPublicShipment(
      toCustomerOrder({
        ...order,
        shippingAddress: parseAddress(order.shippingAddress),
        billingAddress: parseAddress(order.billingAddress),
      }),
    ),
  );

  return {
    orders: ordersWithParsedAddresses,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

/**
 * Get all orders (admin only)
 */
export const getAllOrders = async (query: OrderQueryData) => {
  const {
    page = 1,
    limit = 10,
    status,
    userId,
    giftWrap,
    startDate,
    endDate,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.OrderWhereInput = {};

  if (status) {
    where.status = status;
  }

  if (userId) {
    where.userId = userId;
  }

  if (giftWrap === "pending") {
    // Same rule as the dashboard's "gift wraps to do" count; an explicit status filter still has to match
    where.status = status
      ? (WRAP_TODO_ORDER_STATUSES as readonly string[]).includes(status)
        ? status
        : { in: [] }
      : { in: [...WRAP_TODO_ORDER_STATUSES] };
    where.items = { some: { ...wrapTodoItemWhere } };
  }

  if (giftWrap === "any") {
    // History: every order that was placed with gift wrap, wrapped or not, whatever its status
    where.items = { some: { giftWrap: true } };
  }

  if (startDate || endDate) {
    where.createdAt = {};
    if (startDate) {
      where.createdAt.gte = startDate;
    }
    if (endDate) {
      where.createdAt.lte = endDate;
    }
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: {
        ...CURRENT_SHIPMENT_INCLUDE,
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
        // Spec 054 §4.6 — who entered a manual order.
        createdByStaff: { select: { id: true, fullName: true } },
        payment: { select: ORDER_PAYMENT_SELECT },
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                images: {
                  take: 1,
                  orderBy: { displayOrder: "asc" },
                },
              },
            },
          },
        },
      },
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limitNum,
    }),
    prisma.order.count({ where }),
  ]);

  // Parse addresses and expose only the safe shipment view (spec 055 §5).
  const ordersWithParsedAddresses = orders.map((order) =>
    withPublicShipment({
      ...order,
      shippingAddress: parseAddress(order.shippingAddress),
      billingAddress: parseAddress(order.billingAddress),
    }),
  );

  return {
    orders: ordersWithParsedAddresses,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

/**
 * Get order by ID
 */
export const getOrderById = async (orderId: string, userId?: string, isAdmin = false) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      ...CURRENT_SHIPMENT_INCLUDE,
      payment: { select: ORDER_PAYMENT_SELECT },
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
          phoneNumber: true,
        },
      },
      // Spec 054 §4.6 — who entered a manual order (stripped from customer answers below).
      createdByStaff: { select: { id: true, fullName: true } },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              sku: true,
              images: {
                take: 1,
                orderBy: { displayOrder: "asc" },
              },
            },
          },
        },
      },
    },
  });

  if (!order) {
    throw new NotFoundError("Order not found");
  }

  // Check authorization (users can only view their own orders)
  if (!isAdmin && order.userId !== userId) {
    throw new ForbiddenError("You do not have permission to view this order");
  }

  // Parse addresses. Staff get the full admin shape (source, channel, who entered it, list prices);
  // a customer gets the same order without those staff-only fields (spec 054 §4.6).
  const shapedOrder = {
    ...order,
    shippingAddress: parseAddress(order.shippingAddress),
    billingAddress: parseAddress(order.billingAddress),
  };
  return withPublicShipment(isAdmin ? shapedOrder : toCustomerOrder(shapedOrder));
};

/**
 * Moves an order from the status the caller read to a new one, or refuses if it has moved since. The row stays locked
 * until the transaction ends, so of two requests acting on the same status only one gets through (spec 051 §7.8).
 */
const claimStatusChange = async (
  tx: Prisma.TransactionClient,
  orderId: string,
  from: OrderStatus,
  to: OrderStatus,
): Promise<void> => {
  const claimed = await tx.order.updateMany({
    where: { id: orderId, status: from },
    data: { status: to },
  });
  if (claimed.count === 0) {
    throw new ConflictError(
      "This order was changed while you were updating it. Refresh and try again.",
    );
  }
};

/**
 * Spec 055 §6 — send the shipped email once, when an order with a tracking number first becomes
 * SHIPPED or when its number is first added while shipped. `Order.shippedEmailSentAt` is the
 * idempotency marker (like `deliveredAt` for the delivery email), claimed atomically so two staff
 * tabs cannot both send it. No address means no send and no marker, so adding one later still works.
 * A failed email is logged and never fails the order update.
 */
export const maybeSendShippedEmail = async (orderId: string): Promise<void> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: { select: { id: true, email: true, fullName: true } },
      ...CURRENT_SHIPMENT_INCLUDE,
    },
  });

  if (!order || order.status !== "SHIPPED" || !order.trackingNumber?.trim()) {
    return;
  }

  const customerEmail = order.user?.email ?? order.guestEmail ?? null;
  if (!customerEmail) {
    logger.warn(
      `[OrderShipped] No customer email for order ${order.orderNumber} — shipped email skipped`,
    );
    return;
  }

  const claimed = await prisma.order.updateMany({
    where: { id: orderId, shippedEmailSentAt: null },
    data: { shippedEmailSentAt: new Date() },
  });
  if (claimed.count === 0) {
    return;
  }

  const shipment = order.shipments[0];
  const address = parseAddress(order.shippingAddress) as { fullName?: string } | null;
  const customerName = order.user?.fullName ?? address?.fullName ?? "Customer";

  try {
    await sendOrderShippedEmail(
      order,
      {
        courierName: shipment?.courierName ?? "Courier",
        trackingNumber: order.trackingNumber,
        trackingUrl: shipment?.trackingUrl ?? null,
      },
      { customerEmail, customerName },
    );
    logger.info(`[OrderShipped] Shipped email sent for ${order.orderNumber} to ${customerEmail}`);
  } catch (error) {
    logger.error(`[OrderShipped] Failed to send shipped email for ${order.orderNumber}:`, error);
  }
};

/**
 * Update order status (admin only)
 */
export const updateOrderStatus = async (
  orderId: string,
  data: UpdateOrderStatusData,
  /** Staff id recorded on a shipment saved in the same step (spec 055 §5). */
  staffId?: string,
) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
  });

  if (!order) {
    throw new NotFoundError("Order not found");
  }

  if (data.shipment && (order.status === "CANCELLED" || order.status === "REFUNDED")) {
    throw new BadRequestError(`Cannot add a shipment to order with status ${order.status}`);
  }

  // Validate status transition — only when the status actually changes.
  // A notes-only update (data.status === order.status) stays allowed in
  // terminal states so admins can annotate delivered/cancelled orders.
  const statusChanging = data.status !== order.status;

  if (
    statusChanging &&
    (order.status === "DELIVERED" || order.status === "CANCELLED" || order.status === "REFUNDED")
  ) {
    throw new BadRequestError(`Cannot update order with status ${order.status}`);
  }

  // The status itself is written by `claimStatusChange`; a notes-only save must not write it back,
  // or it could undo a change made since the order was read
  const updateData: Prisma.OrderUpdateInput = {};
  const isCancellation = statusChanging && data.status === "CANCELLED";
  if (isCancellation) {
    updateData.cancelledAt = new Date();
  }

  // Only touch adminNotes when the caller actually sent a notes value —
  // otherwise a status-only change would wipe an existing admin note.
  if (data.notes !== undefined) {
    updateData.adminNotes = data.notes.trim() ? data.notes : null;
  }

  // Set deliveredAt timestamp when status changes to DELIVERED
  if (statusChanging && data.status === "DELIVERED") {
    updateData.deliveredAt = new Date();
  }

  /**
   * Fire the delivery email exactly once — the first time the order reaches
   * DELIVERED — for every payment method (COD, bank transfer, and future
   * gateway orders like PayFast: the trigger is deliberately not keyed on
   * paymentMethod). `order.deliveredAt` is the idempotency marker: a status
   * rollback followed by re-delivery, or repeat saves on an already-delivered
   * order, never re-sends.
   */
  const isFirstDelivery = statusChanging && data.status === "DELIVERED" && !order.deliveredAt;

  const updatedOrder = await prisma.$transaction(async (tx) => {
    if (statusChanging) {
      await claimStatusChange(tx, orderId, order.status, data.status);
    }

    // Cancelling gives the stock back. The claim above is what makes this happen only once.
    if (isCancellation) {
      await restockOrderItems(tx, await tx.orderItem.findMany({ where: { orderId } }));
    }

    // Spec 055 §5: the SHIPPED step may save the shipment in this same transaction.
    if (data.shipment) {
      await saveShipment(tx, {
        ...data.shipment,
        orderId,
        newShipment: false,
        createdByStaffId: staffId ?? null,
      });
    }

    return tx.order.update({
      where: { id: orderId },
      data: updateData,
      include: {
        ...CURRENT_SHIPMENT_INCLUDE,
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
      },
    });
  });

  // Fire the delivery email on the order's first DELIVERED transition only
  // (see `isFirstDelivery`). Guests are contacted via the email captured at
  // checkout (spec 014/033).
  if (isFirstDelivery) {
    const shippingAddr = JSON.parse(updatedOrder.shippingAddress as string) as {
      fullName?: string;
    };
    const customerEmail = updatedOrder.user?.email || updatedOrder.guestEmail || null;
    const customerName = updatedOrder.user?.fullName || shippingAddr.fullName || "Customer";

    if (customerEmail) {
      try {
        await sendOrderDeliveredEmail(
          {
            id: updatedOrder.id,
            orderNumber: updatedOrder.orderNumber,
            displayNumber: updatedOrder.displayNumber,
            total: updatedOrder.total,
            userId: updatedOrder.userId,
            user: updatedOrder.user,
            guestEmail: updatedOrder.guestEmail,
            items: updatedOrder.items.map((item) => ({
              productName: item.productName,
              variantName: item.variantName,
              quantity: item.quantity,
              unitPrice: Number(item.unitPrice),
              totalPrice: Number(item.totalPrice),
              giftWrap: emailGiftWrap(item),
            })),
            shippingAddress: shippingAddr,
            trackingNumber: updatedOrder.trackingNumber,
            courierName: updatedOrder.shipments[0]?.courierName ?? null,
            trackingUrl: updatedOrder.shipments[0]?.trackingUrl ?? null,
          },
          { customerEmail, customerName },
        );
        logger.info(
          `[OrderDelivered] Delivery email sent for ${updatedOrder.orderNumber} to ${customerEmail}`,
        );
      } catch (emailError) {
        logger.error(
          `[OrderDelivered] Failed to send delivery email for ${updatedOrder.orderNumber}:`,
          emailError,
        );
      }
    } else {
      logger.warn(
        `[OrderDelivered] No customer email for order ${updatedOrder.orderNumber} — delivery email skipped`,
      );
    }

    // Spec 056 §5 — schedule the review invite on the first DELIVERED transition only.
    // The service checks the feature switch and skips orders with no email.
    await scheduleReviewInvite(orderId, updatedOrder.deliveredAt ?? new Date());
  }

  // Spec 055 §6 — first SHIPPED with a number (or a number added while shipped).
  if (data.status === "SHIPPED") {
    await maybeSendShippedEmail(orderId);
  }

  // Parse addresses and expose only the safe shipment view (spec 055 §5).
  return withPublicShipment({
    ...updatedOrder,
    shippingAddress: JSON.parse(updatedOrder.shippingAddress as string) as unknown,
    billingAddress: JSON.parse(updatedOrder.billingAddress as string) as unknown,
  });
};

/**
 * Spec 055 §5 — staff save/edit a shipment (or add a re-send with `newShipment`).
 * Returns the full admin order so the panel can refresh from one answer.
 */
export const saveOrderShipment = async (
  orderId: string,
  fields: UpsertShipmentData,
  options: { newShipment: boolean; staffId: string },
): Promise<unknown> => {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) {
    throw new NotFoundError("Order not found");
  }
  if (order.status === "CANCELLED" || order.status === "REFUNDED") {
    throw new BadRequestError(`Cannot add a shipment to order with status ${order.status}`);
  }

  await prisma.$transaction((tx) =>
    saveShipment(tx, {
      ...fields,
      orderId,
      newShipment: options.newShipment,
      createdByStaffId: options.staffId,
    }),
  );

  // Spec 055 §6 — a tracking number first added to an already-shipped order triggers the email.
  if (order.status === "SHIPPED") {
    await maybeSendShippedEmail(orderId);
  }

  return getOrderById(orderId, options.staffId, true);
};

/**
 * Update payment status manually (admin only).
 * Currently used to mark COD payment as collected on delivery. Bank-transfer
 * payments verify through the payment verification flow (spec 023) — they
 * manage their own Payment record and cannot be overridden here.
 */
export const updateOrderPaymentStatus = async (
  orderId: string,
  data: UpdateOrderPaymentStatusData,
) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
  });

  if (!order) {
    throw new NotFoundError("Order not found");
  }

  if (order.paymentMethod !== "COD") {
    throw new BadRequestError(
      "Payment status can only be updated manually for COD orders. Bank-transfer payments are verified through the payment verification flow.",
    );
  }

  if (data.paymentStatus === "PAID" && order.paymentStatus === "PAID") {
    throw new BadRequestError("Payment is already marked as collected");
  }

  // COD orders have no Payment row (only bank transfers create one), so the
  // Order itself carries the collected timestamp — stamped once, on the first
  // transition to PAID, and never overwritten afterwards.
  const updateData: Prisma.OrderUpdateInput = { paymentStatus: data.paymentStatus };
  if (data.paymentStatus === "PAID" && !order.paymentCollectedAt) {
    updateData.paymentCollectedAt = new Date();
  }

  const updatedOrder = await prisma.order.update({
    where: { id: orderId },
    data: updateData,
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
    },
  });

  // Parse addresses
  return {
    ...updatedOrder,
    shippingAddress: JSON.parse(updatedOrder.shippingAddress as string) as unknown,
    billingAddress: JSON.parse(updatedOrder.billingAddress as string) as unknown,
  };
};

/**
 * Cancel order
 */
export const cancelOrder = async (
  orderId: string,
  userId: string,
  data: CancelOrderData,
  isAdmin = false,
) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: true,
    },
  });

  if (!order) {
    throw new NotFoundError("Order not found");
  }

  // Check authorization
  if (!isAdmin && order.userId !== userId) {
    throw new ForbiddenError("You do not have permission to cancel this order");
  }

  // Validate order can be cancelled
  if (order.status === "DELIVERED" || order.status === "CANCELLED" || order.status === "REFUNDED") {
    throw new BadRequestError(`Cannot cancel order with status ${order.status}`);
  }

  if (!isAdmin && (order.status === "SHIPPED" || order.status === "PROCESSING")) {
    throw new BadRequestError("Please contact support to cancel shipped or processing orders");
  }

  // Cancel order and restore stock
  const cancelledOrder = await prisma.$transaction(async (tx) => {
    // Only the request that actually cancels the order may restock it
    await claimStatusChange(tx, orderId, order.status, "CANCELLED");

    const updated = await tx.order.update({
      where: { id: orderId },
      data: {
        cancelReason: data.reason,
        cancelledAt: new Date(),
      },
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
      },
    });

    // Restore stock for each item.
    // Shared with the abandoned-payment sweep (spec 041 §9.2) so the two restock
    // paths cannot drift. The idempotency guard is `claimStatusChange` above.
    await restockOrderItems(tx, order.items);

    return updated;
  });

  // Parse addresses
  return {
    ...cancelledOrder,
    shippingAddress: JSON.parse(cancelledOrder.shippingAddress as string) as unknown,
    billingAddress: JSON.parse(cancelledOrder.billingAddress as string) as unknown,
  };
};

/**
 * Staff mark a gift-wrapped line as wrapped, or undo it (admin only — spec 047).
 * Once a line is wrapped it cannot be taken back, and cancelling the order no longer returns its wrap fee,
 * so the timestamp is the record both rules rely on.
 */
export const setOrderItemWrapped = async (orderId: string, itemId: string, wrapped: boolean) => {
  const item = await prisma.orderItem.findFirst({ where: { id: itemId, orderId } });
  if (!item) {
    throw new NotFoundError("Order item not found");
  }
  if (!item.giftWrap) {
    throw new BadRequestError("This item was not ordered with gift wrap");
  }
  const updated = await prisma.orderItem.update({
    where: { id: itemId },
    data: { wrappedAt: wrapped ? new Date() : null },
  });
  logger.info("[GiftWrap] Item wrapped state changed", { orderId, itemId, wrapped });
  return {
    id: updated.id,
    giftWrap: updated.giftWrap,
    giftWrapFee: Number(updated.giftWrapFee),
    giftMessage: updated.giftMessage,
    wrappedAt: updated.wrappedAt,
  };
};

/**
 * Track guest order by email and order number
 */
export const trackGuestOrder = async (email: string, orderNumber: string) => {
  // The customer types the short number from their email ("IBD-QK418", any case, with or without "IBD-" / "#");
  // older orders and email deep links use the long reference. Either way the email must also match.
  const shortNumber = normalizeDisplayNumber(orderNumber);
  const reference = shortNumber
    ? { displayNumber: shortNumber }
    : { orderNumber: orderNumber.trim() };

  const order = await prisma.order.findFirst({
    where: {
      ...reference,
      OR: [
        { guestEmail: { equals: email.trim(), mode: "insensitive" } },
        { user: { email: { equals: email.trim(), mode: "insensitive" } } }, // Also allow tracking converted orders
      ],
    },
    include: {
      ...CURRENT_SHIPMENT_INCLUDE,
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              images: {
                take: 1,
                orderBy: { displayOrder: "asc" },
              },
            },
          },
        },
      },
    },
  });

  if (!order) {
    throw new NotFoundError("Order not found or email does not match");
  }

  // Return sanitized order (no payment details, no admin notes)
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    displayNumber: order.displayNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    // An order the shop took itself has no receipt for the customer to upload (spec 054 §4.4). Only this answer to
    // that question leaves the server, not how the order was entered.
    receiptUploadAllowed: order.source !== "MANUAL",
    items: order.items.map((item) => ({
      id: item.id,
      productName: item.productName,
      sku: item.sku,
      // The chosen size or colour, so the tracking page shows the same line as the emails (spec 051 §7.9)
      variantName: item.variantName,
      variantAttributes: item.variantAttributes,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      totalPrice: Number(item.totalPrice),
      // Deals and kits (spec 057 FE 4c): the same facts the account's order view shows, so the tracking page can
      // name the deal on a line and show a kit as one block. `totalPrice` is the truth for a kit part.
      regularUnitPrice: item.regularUnitPrice == null ? null : Number(item.regularUnitPrice),
      dealType: item.dealType ?? null,
      dealName: item.dealName ?? null,
      kitName: item.kitName ?? null,
      kitGroupId: item.kitGroupId ?? null,
      kitQuantity: item.kitQuantity ?? null,
      giftWrap: item.giftWrap,
      giftWrapFee: Number(item.giftWrapFee),
      giftMessage: item.giftMessage,
      product: item.product,
    })),
    shippingAddress: parseAddress(order.shippingAddress),
    subtotal: Number(order.subtotal),
    giftWrapTotal: Number(order.giftWrapTotal),
    // Without these the lines never add up to the total: total = subtotal + shipping + tax - discount + gift wrap.
    shippingCost: Number(order.shippingCost ?? 0),
    tax: Number(order.taxAmount ?? 0),
    discountAmount: Number(order.discountAmount ?? 0),
    autoDiscountAmount: Number(order.autoDiscountAmount ?? 0),
    autoDiscountName: order.autoDiscountName ?? null,
    spendDealName: order.spendDealName ?? null,
    total: Number(order.total),
    trackingNumber: order.trackingNumber,
    shipment: toPublicShipment(order.shipments?.[0] ?? null),
    estimatedDelivery: order.estimatedDelivery,
    deliveredAt: order.deliveredAt,
    createdAt: order.createdAt,
  };
};
