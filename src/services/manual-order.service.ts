import { collapseKitLines } from "@services/kit-email.js";
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import type { OrderStatus, PaymentStatus } from "@prisma/client";
import { prisma } from "@config/database.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@utils/errors.js";
import { ApiError } from "@utils/errors.js";
import { ERROR_CODES, HTTP_STATUS } from "@utils/constants.js";
import logger from "@utils/logger.js";
import { emailGiftWrap, getGiftWrapContext } from "@services/gift-wrap.service.js";
import {
  sendManualOrderAdminNotification,
  sendOrderPendingVerificationEmail,
  sendOrderReceiptEmail,
  sendPaymentApprovedEmail,
} from "./email.service.js";
import { buildOrderReceiptData } from "./order-email.service.js";
import type { CreateManualOrderData } from "@validators/order.validator.js";
import {
  ORDER_CREATE_INCLUDE,
  calculateOrderTotals,
  createOrderDisplayNumber,
  decrementOrderStock,
  insertManualOrder,
  linkIdempotencyClaim,
  parseAddress,
  prepareManualOrderItems,
  resolveShippingCost,
  shapeCreatedOrder,
} from "./order-shared.js";
import { assertIdempotencyKey } from "./idempotency.service.js";
import {
  assertKitsOrderable,
  buildKitOrderLines,
  kitsTotal,
  resolveKits,
} from "@services/kit-basket.service.js";

/** A claim with no order after this long is assumed abandoned and can be retaken. */
const STALE_CLAIM_MS = 2 * 60 * 1000;

/** Stable JSON for request hashing. */
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
};

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** Admin-shaped reload of a manual order for replay (spec 054 §4.6). */
export const loadManualOrder = async (orderId: string) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: ORDER_CREATE_INCLUDE,
  });
  if (!order) throw new NotFoundError("Order not found");
  return {
    ...order,
    shippingAddress: parseAddress(order.shippingAddress),
    billingAddress: parseAddress(order.billingAddress),
  };
};

const shaped = shapeCreatedOrder;

type CreatedManualOrder = Awaited<ReturnType<typeof insertManualOrder>>;

/** Minimal order shape the bank-transfer emails read (spec 054 §4.4/§4.5). */
const bankTransferEmailOrder = (order: CreatedManualOrder) => ({
  id: order.id,
  orderNumber: order.orderNumber,
  displayNumber: order.displayNumber,
  total: order.total,
  subtotal: Number(order.subtotal),
  shippingCost: Number(order.shippingCost),
  discountAmount: Number(order.discountAmount),
  spendDealName: order.spendDealName,
  userId: order.userId,
  user: null,
  guestEmail: order.guestEmail,
  items: collapseKitLines(order.items).map((item) => ({
    productName: item.productName,
    variantName: item.variantName,
    quantity: item.quantity,
    unitPrice: Number(item.unitPrice),
    totalPrice: Number(item.totalPrice),
    giftWrap: emailGiftWrap(item),
  })),
  giftWrapTotal: order.giftWrapTotal,
});

/**
 * Spec 054 §4.3 — staff manual order, Phase 2 (COD). Same shared order steps as
 * the web checkout; staff-only fields; admin-only price/fee/discount overrides;
 * always source=MANUAL with channel + createdByStaffId; idempotency scope=staff.
 */
export const createManualOrder = async (
  data: CreateManualOrderData,
  staffUserId: string,
  options: { idempotencyClaimId?: string } = {},
) => {
  const staff = await prisma.user.findUnique({
    where: { id: staffUserId },
    select: { role: true },
  });
  if (!staff) throw new BadRequestError("Staff user not found");
  const isAdmin = staff.role === "ADMIN";

  // Moderators cannot change any price/fee/discount (spec 054 §2 decision 3 / decision 6).
  if (!isAdmin) {
    const hasPriceOverride = data.items.some((item) => item.unitPrice !== undefined);
    if (hasPriceOverride || data.shippingCost !== undefined || (data.discountAmount ?? 0) > 0) {
      throw new ForbiddenError("Only admins may override prices, delivery fee, or discounts");
    }
  }

  const wrapCtx = await getGiftWrapContext();
  const prepared = await prepareManualOrderItems(data.items, wrapCtx, isAdmin);
  const { giftWrapTotal, autoDiscountAmount, autoDiscountName, spend } = prepared;

  // Kits (spec 057 §6): at their set price, one line per part. Staff cannot change a kit's price, and a kit is left
  // out of spend and save (it is never full price), so only the goods total grows.
  const resolvedKits = await resolveKits(data.kits ?? []);
  assertKitsOrderable(resolvedKits);
  const kitLines = buildKitOrderLines(resolvedKits);
  const orderItems = [...prepared.orderItems, ...kitLines];
  const subtotal = prepared.subtotal + kitsTotal(resolvedKits);

  // The server computes the method's delivery cost; an admin may override it for this order only
  // (owner decision 2026-12-01, revised). The original method cost is snapshotted when it changes.
  const { shippingMethodId, shippingCost: computedShippingCost } = await resolveShippingCost(
    data.shippingMethodId,
    subtotal,
  );
  let finalShippingCost = computedShippingCost;
  let listShippingCost: number | null = null;
  if (data.shippingCost !== undefined) {
    if (!isAdmin) throw new ForbiddenError("Only admins may override the delivery fee");
    if (Math.abs(data.shippingCost - computedShippingCost) > 0.005) {
      listShippingCost = computedShippingCost;
    }
    finalShippingCost = data.shippingCost;
  }

  const manualDiscount = data.discountAmount ?? 0;
  if (manualDiscount > subtotal) {
    throw new BadRequestError("Discount cannot exceed the goods total");
  }
  if (manualDiscount > 0 && !data.discountReason) {
    throw new BadRequestError("Discount reason is required when discount is above 0");
  }

  // Spend and save applies on its own (spec 057 §9), unless staff entered a bigger manual discount: only the
  // bigger saving applies, and a tie goes to spend and save, as for a promo code.
  const spendSaving = spend?.saving ?? 0;
  const spendWins = spend !== null && spendSaving > 0 && spendSaving >= manualDiscount;
  const discountAmount = spendWins ? spendSaving : manualDiscount;
  const spendDealName = spendWins ? spend.dealName : null;
  const discountReason = spendWins
    ? `Spend and save: ${spend.dealName}`
    : (data.discountReason ?? null);

  const { tax, calculatedTotal } = calculateOrderTotals({
    subtotal,
    giftWrapTotal,
    shippingCost: finalShippingCost,
    discountAmount,
  });

  // expectedTotal is required; mismatch -> 409 with recalculated totals (decision 6).
  const difference = Math.abs(calculatedTotal - data.expectedTotal);
  if (difference > 0.01) {
    logger.warn("Manual order total mismatch", {
      expectedTotal: data.expectedTotal,
      calculatedTotal,
      difference,
      staffUserId,
    });
    throw new ConflictError(
      `Price mismatch detected. Recalculated total: ${calculatedTotal.toFixed(2)}. Please review and try again.`,
    );
  }

  // Spec 054 §4.4: COD and a bank transfer that has not arrived yet start PENDING; a transfer
  // marked received is CONFIRMED + PAID at creation. Manual orders never use XPAY_ONLINE.
  const isCod = data.paymentMethod === "COD";
  const isBankTransfer = data.paymentMethod === "BANK_TRANSFER";
  const paymentReceived = isBankTransfer && data.paymentReceived === true;
  const orderStatus: OrderStatus = isCod || paymentReceived ? "CONFIRMED" : "PENDING";
  const orderPaymentStatus: PaymentStatus = paymentReceived ? "PAID" : "PENDING";
  const paidAt = paymentReceived ? new Date() : null;

  const shippingAddress = {
    fullName: data.fullName,
    phoneNumber: data.phoneNumber,
    addressLine1: data.addressLine1,
    addressLine2: data.addressLine2 ?? null,
    city: data.city,
    state: data.state,
    postalCode: data.postalCode ?? null,
    country: "Pakistan",
  };

  const order = await prisma.$transaction(async (tx) => {
    const displayNumber = await createOrderDisplayNumber(tx);

    const newOrder = await insertManualOrder(tx, {
      displayNumber,
      userId: null, // manual orders never auto-attach an account (spec 054 §4.3)
      guestEmail: data.email ?? null,
      guestPhone: data.phoneNumber,
      source: "MANUAL",
      channel: data.channel ?? null,
      createdByStaffId: staffUserId,
      status: orderStatus,
      paymentMethod: data.paymentMethod,
      paymentStatus: orderPaymentStatus,
      subtotal,
      shippingCost: finalShippingCost,
      listShippingCost,
      discountAmount,
      discountReason,
      autoDiscountAmount,
      autoDiscountName,
      spendDealName,
      tax,
      total: calculatedTotal,
      giftWrapTotal,
      promoCodeId: null,
      shippingMethodId: shippingMethodId ?? null,
      shippingAddress: JSON.stringify(shippingAddress),
      billingAddress: JSON.stringify(shippingAddress),
      notes: data.notes ?? null,
      orderItems,
    });

    // Bank transfers own a Payment row (spec 054 §4.4); a manual order has no receipt, so the
    // admin settles a not-yet transfer through the existing verification flow. COD keeps none.
    if (isBankTransfer) {
      await tx.payment.create({
        data: {
          orderId: newOrder.id,
          paymentMethod: "BANK_TRANSFER",
          paymentStatus: orderPaymentStatus,
          amount: calculatedTotal,
          accountUsed: data.paymentAccountSelected ?? null,
          verifiedAt: paidAt,
          verifiedBy: paymentReceived ? staffUserId : null,
          paidAt,
        },
      });
    }

    if (options.idempotencyClaimId) {
      await linkIdempotencyClaim(tx, options.idempotencyClaimId, newOrder.id);
    }

    await decrementOrderStock(tx, orderItems);

    return newOrder;
  });

  // Post-commit emails (best-effort, never block order creation).
  try {
    // Dedicated manual admin notice, always sent, says "manual" + channel (decision 6).
    await sendManualOrderAdminNotification({
      orderId: order.id,
      orderNumber: order.orderNumber,
      displayNumber: order.displayNumber ?? null,
      orderDate: order.createdAt.toLocaleDateString("en-US", {
        // The shop's own clock, whatever the server runs on (production is on UTC)
        timeZone: "Asia/Karachi",
        year: "numeric",
        month: "long",
        day: "numeric",
      }),
      customerName: data.fullName,
      customerEmail: order.guestEmail ?? "",
      userId: order.userId ?? "",
      items: collapseKitLines(order.items).map((item) => ({
        name: item.productName,
        sku: item.sku,
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice),
        totalPrice: Number(item.totalPrice),
        variantName: item.variantName,
      })),
      subtotal: Number(order.subtotal),
      shippingCost: Number(order.shippingCost),
      giftWrapTotal: Number(order.giftWrapTotal),
      total: Number(order.total),
      paymentMethod: order.paymentMethod,
      paymentReceived,
      shippingAddress: {
        fullName: data.fullName,
        phoneNumber: data.phoneNumber,
        addressLine1: data.addressLine1,
        city: data.city,
        postalCode: data.postalCode ?? "",
        country: "Pakistan",
      },
      source: "MANUAL",
      channel: order.channel ?? null,
      staffId: staffUserId,
    });

    // Customer email only when present (decision 6: no email when no address).
    const customerEmail = order.guestEmail;
    if (customerEmail) {
      if (isCod) {
        const orderEmailData = buildOrderReceiptData(order, {
          customerEmail,
          customerName: data.fullName,
        });
        await sendOrderReceiptEmail(customerEmail, orderEmailData);
      } else if (paymentReceived) {
        // Received transfer: the payment-approved email, NOT the pending-verification one whose
        // "we received your receipt" copy would be false (spec 054 §4.5).
        await sendPaymentApprovedEmail(
          {
            ...bankTransferEmailOrder(order),
            shippingAddress: JSON.stringify(shippingAddress),
          },
          { customerEmail, customerName: data.fullName },
        );
      } else {
        // Not yet received: pending-verification email with receipt-independent copy (§4.5).
        await sendOrderPendingVerificationEmail(bankTransferEmailOrder(order), null, {
          customerEmail,
          customerName: data.fullName,
          accountUsed: data.paymentAccountSelected ?? null,
          receiptExpected: false,
        });
      }
    }
  } catch (emailError) {
    logger.error(`Failed to send manual order emails for order ${order.id}`, emailError);
  }

  return shaped(order);
};

/** Spec 054 §4.3 / spec 053 §5 — required Idempotency-Key, scope=staff. */
export const createManualOrderWithIdempotency = async (
  data: CreateManualOrderData,
  staffUserId: string,
  idempotencyKey: string | undefined,
  options: { requireKey?: boolean } = {},
): Promise<{ order: Awaited<ReturnType<typeof loadManualOrder>>; replayed: boolean }> => {
  if (!idempotencyKey) {
    if (options.requireKey ?? true) {
      throw new ApiError(
        HTTP_STATUS.BAD_REQUEST,
        ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED,
        "An Idempotency-Key is required. Please review your order and try again.",
      );
    }
    const order = await createManualOrder(data, staffUserId);
    return { order: await loadManualOrder(order.id), replayed: false };
  }

  const key = assertIdempotencyKey(idempotencyKey);
  const scope = `staff:${staffUserId}`;
  const requestHash = crypto.createHash("sha256").update(stableStringify(data)).digest("hex");

  for (let attempt = 0; attempt < 2; attempt++) {
    let claimId: string;

    try {
      const claim = await prisma.idempotencyKey.create({
        data: { scope, key, requestHash },
        select: { id: true },
      });
      claimId = claim.id;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;

      const existing = await prisma.idempotencyKey.findUnique({
        where: { scope_key: { scope, key } },
      });

      if (!existing) continue; // vanished; retry once

      if (existing.orderId) {
        if (existing.requestHash !== requestHash) {
          throw new ApiError(
            HTTP_STATUS.UNPROCESSABLE_ENTITY,
            ERROR_CODES.IDEMPOTENCY_MISMATCH,
            "This order attempt was already used with different order details. Please review your order and try again.",
          );
        }
        return { order: await loadManualOrder(existing.orderId), replayed: true };
      }

      const staleCutoff = new Date(Date.now() - STALE_CLAIM_MS);
      if (existing.createdAt < staleCutoff) {
        const retaken = await prisma.idempotencyKey.updateMany({
          where: { id: existing.id, orderId: null, createdAt: { lt: staleCutoff } },
          data: { createdAt: new Date(), requestHash },
        });
        if (retaken.count === 1) {
          claimId = existing.id;
        } else {
          throw new ConflictError(
            "This order is still being processed. Please wait a moment and try again.",
          );
        }
      } else {
        throw new ConflictError(
          "This order is still being processed. Please wait a moment and try again.",
        );
      }
    }

    try {
      const order = await createManualOrder(data, staffUserId, { idempotencyClaimId: claimId });
      return { order: await loadManualOrder(order.id), replayed: false };
    } catch (error) {
      await prisma.idempotencyKey
        .deleteMany({ where: { id: claimId, orderId: null } })
        .catch((deleteError: unknown) => {
          logger.error("[Idempotency] Failed to release a failed claim", {
            claimId,
            error: deleteError instanceof Error ? deleteError.message : String(deleteError),
          });
        });
      throw error;
    }
  }

  throw new ConflictError(
    "This order is still being processed. Please wait a moment and try again.",
  );
};
