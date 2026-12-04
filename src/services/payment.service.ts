import { collapseKitLines } from "@services/kit-email.js";
import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError, ConflictError } from "@utils/errors.js";
import logger from "@utils/logger.js";
import type { Prisma } from "@prisma/client";
import type {
  PendingVerificationQueryData,
  VerificationHistoryQueryData,
} from "@validators/payment.validator.js";
import {
  sendAdminPaymentReceiptEmail,
  sendAdminOrderNotification,
  sendPaymentApprovedEmail,
  sendPaymentRejectedEmail,
} from "./email.service.js";
import { getSignedReceiptUrl } from "./receipt-url.service.js";
import { emailGiftWrap } from "@services/gift-wrap.service.js";
import type { CreateOrderData } from "@validators/order.validator.js";

// ============================================
// ADMIN PAYMENT VERIFICATION SERVICES (Spec 023)
// ============================================

/** Signed URL TTL for API responses — fresh per request, never cached */
const API_URL_TTL = 3600; // 1 hour

/** Guest orders keep the customer name inside the shipping address JSON */
const getCustomerName = (order: {
  user?: { fullName: string } | null;
  guestEmail?: string | null;
  shippingAddress: unknown;
}): string => {
  if (order.user?.fullName) {
    return order.user.fullName;
  }
  try {
    const addr =
      typeof order.shippingAddress === "string"
        ? (JSON.parse(order.shippingAddress) as { fullName?: string })
        : (order.shippingAddress as { fullName?: string });
    if (addr?.fullName) {
      return addr.fullName;
    }
  } catch {
    // fall through
  }
  return order.guestEmail ?? "Guest customer";
};

const isPdfReceipt = (publicId: string): boolean => publicId.toLowerCase().endsWith(".pdf");

/**
 * Get bank transfer orders awaiting verification (admin)
 */
export const getPendingVerifications = async (query: PendingVerificationQueryData) => {
  const { page = 1, limit = 20, sortBy = "newest", timeRange = "all" } = query;
  const skip = (page - 1) * limit;

  const createdAt: Prisma.DateTimeFilter | undefined = (() => {
    const now = new Date();
    switch (timeRange) {
      case "today":
        return { gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()) };
      case "week":
        return { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) };
      case "month":
        return { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) };
      default:
        return undefined;
    }
  })();

  const orderBy: Prisma.OrderOrderByWithRelationInput[] = (() => {
    switch (sortBy) {
      case "oldest":
        return [{ createdAt: "asc" }];
      case "amount":
        return [{ total: "desc" }];
      default:
        return [{ createdAt: "desc" }];
    }
  })();

  const where: Prisma.OrderWhereInput = {
    status: "PENDING",
    paymentMethod: "BANK_TRANSFER",
    ...(createdAt ? { createdAt } : {}),
  };

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      include: {
        user: { select: { id: true, fullName: true, email: true } },
        payment: true,
        items: {
          include: {
            product: { select: { id: true, name: true, slug: true } },
          },
        },
      },
    }),
    prisma.order.count({ where }),
  ]);

  return {
    orders: orders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      displayNumber: order.displayNumber,
      customer: {
        id: order.user?.id ?? null,
        fullName: getCustomerName(order),
        email: order.user?.email ?? order.guestEmail,
        isGuest: !order.user,
      },
      total: Number(order.total),
      paymentAccountUsed: order.payment?.accountUsed ?? null,
      // Spec 054 §4.6 / storefront 051 §2: a manual transfer has no receipt to show.
      source: order.source,
      receiptUrl: order.payment?.receiptPublicId
        ? getSignedReceiptUrl(
            order.payment.receiptPublicId,
            isPdfReceipt(order.payment.receiptPublicId) ? "raw" : "image",
            API_URL_TTL,
          )
        : null,
      receiptUploadedAt: order.payment?.createdAt ?? null,
      createdAt: order.createdAt,
      items: order.items.map((item) => ({
        productName: item.productName,
        variantName: item.variantName,
        quantity: item.quantity,
        price: Number(item.unitPrice),
      })),
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

/**
 * Approve or reject a bank transfer payment (admin).
 * Both order status and payment status transition in a single transaction.
 */
export const verifyPayment = async (
  orderId: string,
  data: { approved: boolean; rejectionReason?: string | undefined },
  adminId: string,
) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { user: true, payment: true },
  });

  if (!order) {
    throw new NotFoundError("Order not found");
  }

  if (order.paymentMethod !== "BANK_TRANSFER") {
    throw new BadRequestError("This order was not paid via bank transfer");
  }

  if (order.status !== "PENDING") {
    throw new ConflictError("This order has already been verified");
  }

  if (!data.approved && !data.rejectionReason) {
    throw new BadRequestError("Rejection reason is required when rejecting a payment");
  }

  const verifiedAt = new Date();

  const [updatedOrder, updatedPayment] = await prisma.$transaction([
    prisma.order.update({
      where: { id: orderId },
      data: {
        status: data.approved ? "CONFIRMED" : "PAYMENT_REJECTED",
        paymentStatus: data.approved ? "PAID" : "FAILED",
      },
    }),
    prisma.payment.update({
      where: { orderId },
      data: {
        paymentStatus: data.approved ? "PAID" : "FAILED",
        verifiedAt,
        verifiedBy: adminId,
        rejectedReason: data.approved ? null : data.rejectionReason!,
        paidAt: data.approved ? verifiedAt : null,
      },
    }),
  ]);

  logger.info("[PaymentVerification] Payment verification completed", {
    orderId,
    adminId,
    approved: data.approved,
    reason: data.rejectionReason ?? null,
  });

  // Notify the customer + admin (best-effort — never blocks the verification).
  // On APPROVE, the bank-transfer order's full confirmation is sent here (not at
  // checkout): customer gets the complete order-confirmed email, admin gets the
  // standard order notification — same as the COD checkout-time flow.
  const customerEmail = order.user?.email ?? order.guestEmail;
  const customerName = getCustomerName(order);
  if (customerEmail) {
    try {
      if (data.approved) {
        // Re-fetch the order with items + relations for the full confirmation
        const fullOrder = await prisma.order.findUnique({
          where: { id: orderId },
          include: {
            user: true,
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
          },
        });

        if (fullOrder) {
          const emailOrder = {
            ...fullOrder,
            items: collapseKitLines(fullOrder.items).map((item) => ({
              productName: item.productName,
              variantName: item.variantName,
              quantity: item.quantity,
              unitPrice: Number(item.unitPrice),
              totalPrice: Number(item.totalPrice),
              giftWrap: emailGiftWrap(item),
            })),
            subtotal: Number(fullOrder.subtotal),
            shippingCost: Number(fullOrder.shippingCost),
            shippingAddress: fullOrder.shippingAddress as unknown as string,
          };

          // Customer: full order confirmation (replaces checkout-time receipt)
          await sendPaymentApprovedEmail(emailOrder, {
            customerEmail,
            customerName,
          });

          // Admin: standard order notification — same email COD orders get
          // at checkout, following the established orderEmailData shape
          const shippingAddr = JSON.parse(fullOrder.shippingAddress as string) as Partial<
            CreateOrderData["shippingAddress"]
          >;
          await sendAdminOrderNotification({
            orderId: fullOrder.id,
            orderNumber: fullOrder.orderNumber,
            displayNumber: fullOrder.displayNumber,
            orderDate: fullOrder.createdAt.toLocaleDateString("en-US", {
              // The shop's own clock, whatever the server runs on (production is on UTC)
              timeZone: "Asia/Karachi",
              year: "numeric",
              month: "long",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            }),
            customerName,
            customerEmail,
            userId: fullOrder.userId ?? "",
            items: collapseKitLines(fullOrder.items).map((item) => {
              let variantAttributes: Record<string, string> | null = null;
              if (item.variantAttributes) {
                try {
                  variantAttributes =
                    typeof item.variantAttributes === "string"
                      ? (JSON.parse(item.variantAttributes) as Record<string, string>)
                      : (item.variantAttributes as Record<string, string>);
                } catch {
                  variantAttributes = item.variantAttributes as Record<string, string>;
                }
              }
              return {
                name: item.productName,
                sku: item.sku,
                quantity: item.quantity,
                unitPrice: Number(item.unitPrice),
                totalPrice: Number(item.totalPrice),
                variantName: item.variantName,
                variantAttributes,
                giftWrap: emailGiftWrap(item),
              };
            }),
            subtotal: Number(fullOrder.subtotal),
            giftWrapTotal: Number(fullOrder.giftWrapTotal),
            total: Number(fullOrder.total),
            paymentMethod: fullOrder.paymentMethod,
            shippingAddress: {
              fullName: shippingAddr.fullName || "",
              phoneNumber: shippingAddr.phoneNumber || "",
              addressLine1: shippingAddr.addressLine1 || "",
              addressLine2: shippingAddr.addressLine2,
              city: shippingAddr.city || "",
              postalCode: shippingAddr.postalCode || "",
              country: shippingAddr.country || "Pakistan",
            },
          });
        }
      } else {
        // `updatedPayment` (the row written inside the transaction) — NOT
        // `order.payment`. The order was loaded before the update, so its
        // payment relation still holds the previous `rejectedReason` (null on a
        // first rejection, or after a re-upload reset it), which meant the
        // customer's email always fell back to the generic "receipt could not be
        // verified" text instead of the reason the admin picked (TC-038/TC-039).
        await sendPaymentRejectedEmail(
          { ...updatedOrder, guestEmail: order.guestEmail },
          updatedPayment,
          {
            customerEmail,
            customerName,
            // Manual orders never have a customer receipt to re-upload (spec 054 §4.4).
            allowReceiptUpload: order.source !== "MANUAL",
          },
        );
      }
    } catch (emailError) {
      logger.error(`Failed to send payment verification email for order ${orderId}:`, emailError);
    }
  }

  return {
    orderId,
    status: updatedOrder.status,
    verifiedAt: verifiedAt.toISOString(),
  };
};

/**
 * Verification history (admin) — approved and rejected bank transfer orders
 */
export const getVerificationHistory = async (query: VerificationHistoryQueryData) => {
  const { page = 1, limit = 20, status = "all", dateFrom, dateTo } = query;
  const skip = (page - 1) * limit;

  const paymentStatusFilter =
    status === "approved" ? "PAID" : status === "rejected" ? "FAILED" : undefined;

  const where: Prisma.PaymentWhereInput = {
    paymentMethod: "BANK_TRANSFER",
    verifiedAt: { not: null },
    ...(paymentStatusFilter ? { paymentStatus: paymentStatusFilter } : {}),
    ...(dateFrom || dateTo
      ? {
          verifiedAt: {
            ...(dateFrom ? { gte: dateFrom } : {}),
            ...(dateTo ? { lte: dateTo } : {}),
          },
        }
      : {}),
  };

  // verifiedAt filter must merge — rebuild carefully
  if (dateFrom || dateTo) {
    where.verifiedAt = {
      not: null,
      ...(dateFrom ? { gte: dateFrom } : {}),
      ...(dateTo ? { lte: dateTo } : {}),
    };
  }

  const [payments, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: { verifiedAt: "desc" },
      skip,
      take: limit,
      include: {
        order: {
          include: {
            user: { select: { id: true, fullName: true, email: true } },
          },
        },
      },
    }),
    prisma.payment.count({ where }),
  ]);

  return {
    history: payments.map((payment) => ({
      paymentId: payment.id,
      orderId: payment.orderId,
      orderNumber: payment.order.orderNumber,
      displayNumber: payment.order.displayNumber,
      customer: {
        id: payment.order.user?.id ?? null,
        fullName: getCustomerName(payment.order),
        email: payment.order.user?.email ?? payment.order.guestEmail,
        isGuest: !payment.order.user,
      },
      amount: Number(payment.amount),
      status: payment.paymentStatus === "PAID" ? "approved" : "rejected",
      rejectedReason: payment.rejectedReason,
      source: payment.order.source,
      receiptUrl: payment.receiptPublicId
        ? getSignedReceiptUrl(
            payment.receiptPublicId,
            isPdfReceipt(payment.receiptPublicId) ? "raw" : "image",
            API_URL_TTL,
          )
        : null,
      verifiedBy: payment.verifiedBy,
      verifiedAt: payment.verifiedAt,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

/**
 * Notify admin about a re-uploaded receipt on a previously rejected order
 * (called from the re-upload endpoint)
 */
export const notifyAdminOfReUpload = async (orderId: string): Promise<void> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { user: true, payment: true },
  });

  if (!order || !order.payment?.receiptPublicId) {
    return;
  }

  const customerName = getCustomerName(order);
  const customerEmail = order.user?.email ?? order.guestEmail ?? "unknown";

  await sendAdminPaymentReceiptEmail(order, order.payment, {
    customerName,
    customerEmail,
    accountUsed: order.payment.accountUsed,
  });
};
