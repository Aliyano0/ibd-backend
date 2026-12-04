/**
 * Order-confirmation email assembly (spec 041 §10 — gap **G-2**).
 *
 * Before this module the receipt + admin-notification pair was sent from checkout
 * only, for every method except bank transfer. For `XPAY_ONLINE` that announced an
 * order as confirmed **before any money moved**, and because the XPay success path
 * never called the email service, nothing at all was sent when the payment did
 * succeed — both halves of the §10 table were wrong in opposite directions.
 *
 * §10 makes the receipt a consequence of *"payment succeeded (verified webhook)"*,
 * so the pair now has two callers:
 *  · checkout (`order.service.ts`) — COD and the non-bank-transfer paths, where the
 *    order genuinely is confirmed at that moment
 *  · the XPay success transition (`xpay.service.ts` → `applySucceededIntent`), which
 *    is the only place we know the money arrived
 *
 * The mapping lives here rather than in either caller so the two cannot drift into
 * sending differently-shaped receipts for the same order.
 */

import { prisma } from "@config/database.js";
import { sendAdminOrderNotification, sendOrderReceiptEmail } from "./email.service.js";
import type { OrderReceiptData } from "./email.service.js";
import logger from "@utils/logger.js";
import { collapseKitLines } from "@services/kit-email.js";
import { discountName } from "@services/email/templates/shared.js";
import { emailGiftWrap } from "@services/gift-wrap.service.js";

/**
 * The slice of an `Order` a receipt needs.
 *
 * Structural on purpose: a Prisma row loaded with `items` + `user` satisfies it
 * directly, without either caller naming a generated Prisma type.
 */
export interface OrderReceiptSource {
  id: string;
  orderNumber: string;
  displayNumber?: string | null;
  createdAt: Date;
  userId: string | null;
  paymentMethod: string;
  subtotal: unknown;
  /**
   * Stored delivery charge. `unknown` like the other money fields because this is a
   * structural type fed straight from a Prisma row, where Decimal arrives as unknown.
   */
  shippingCost?: unknown;
  total: unknown;
  discountAmount?: unknown;
  spendDealName?: string | null;
  promoCodeId?: string | null;
  shippingAddress: unknown;
  items: Array<{
    productName: string;
    sku: string;
    quantity: number;
    unitPrice: unknown;
    totalPrice: unknown;
    variantName: string | null;
    variantAttributes: unknown;
    giftWrap?: boolean | null;
    giftWrapFee?: unknown;
    giftMessage?: string | null;
    kitGroupId?: string | null;
    kitName?: string | null;
    kitQuantity?: number | null;
  }>;
  giftWrapTotal?: unknown;
}

/** Recipient details, resolved by the caller (registered customer vs guest). */
export interface ReceiptIdentity {
  customerEmail: string;
  customerName: string;
}

/**
 * `shippingAddress`/`variantAttributes` reach us either as parsed JSON or as the
 * raw string Prisma returns for a `Json`/text column, depending on the path. Both
 * are accepted; anything else is treated as absent rather than throwing, because a
 * malformed address must not be able to block a receipt for a paid order.
 */
const asRecord = (value: unknown): Record<string, unknown> | null => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }

  return null;
};

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

const asVariantAttributes = (value: unknown): Record<string, string> | null => {
  const record = asRecord(value);
  if (!record) return null;

  const entries = Object.entries(record).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );

  return entries.length > 0 ? Object.fromEntries(entries) : null;
};

/** Maps a loaded order onto the shape the receipt/admin templates expect. */
export const buildOrderReceiptData = (
  order: OrderReceiptSource,
  identity: ReceiptIdentity,
): OrderReceiptData => {
  const address = asRecord(order.shippingAddress) ?? {};

  const shippingAddress: OrderReceiptData["shippingAddress"] = {
    fullName: asString(address["fullName"]),
    phoneNumber: asString(address["phoneNumber"]),
    addressLine1: asString(address["addressLine1"]),
    city: asString(address["city"]),
    postalCode: asString(address["postalCode"]),
    country: asString(address["country"]) || "Pakistan",
  };

  // Assigned conditionally because `exactOptionalPropertyTypes` is on: an absent
  // second address line must be an absent key, not an explicit `undefined`.
  const addressLine2 = asString(address["addressLine2"]);
  if (addressLine2) shippingAddress.addressLine2 = addressLine2;

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    displayNumber: order.displayNumber ?? null,
    orderDate: order.createdAt.toLocaleDateString("en-US", {
      // The shop's own clock, whatever the server runs on (production is on UTC)
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
    customerName: identity.customerName,
    customerEmail: identity.customerEmail,
    userId: order.userId ?? "",
    items: collapseKitLines(order.items).map((item) => ({
      name: item.productName,
      sku: item.sku,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      totalPrice: Number(item.totalPrice),
      variantName: item.variantName,
      variantAttributes: asVariantAttributes(item.variantAttributes),
      giftWrap: emailGiftWrap(item),
    })),
    subtotal: Number(order.subtotal),
    giftWrapTotal: Number(order.giftWrapTotal ?? 0),
    // Threshold-dependent: order.service.ts charges `conditionalCost` below
    // `freeShippingThreshold` and 0 at or above it, so this is 0 or a real amount and
    // never absent on a persisted order. `null` (pre-migration rows) is left undefined
    // so the template omits the line instead of printing a fabricated "FREE".
    ...(order.shippingCost === null || order.shippingCost === undefined
      ? {}
      : { shippingCost: Number(order.shippingCost) }),
    discountAmount: Number(order.discountAmount ?? 0),
    discountLabel: discountName(order),
    total: Number(order.total),
    paymentMethod: order.paymentMethod,
    shippingAddress,
  };
};

/** Who a customer-facing notification goes to, resolved from the order itself. */
export interface OrderRecipient {
  email: string;
  name: string;
}

/**
 * Resolves a customer notification's recipient: the account holder when the order
 * belongs to one, otherwise the guest email captured at checkout.
 *
 * The name falls back to the delivery address because a guest order has no `User`
 * row to read it from — `Order` stores only `guestEmail`, never a guest name.
 *
 * An empty `email` means "no reachable recipient", which callers treat as a
 * skip-and-log: an `EmailLog` row addressed to nobody is worse than no row.
 */
export const resolveOrderRecipient = (order: {
  guestEmail: string | null;
  user: { email: string; fullName: string } | null;
  shippingAddress: unknown;
}): OrderRecipient => {
  const address = asRecord(order.shippingAddress) ?? {};

  return {
    email: order.user?.email ?? order.guestEmail ?? "",
    name: order.user?.fullName ?? asString(address["fullName"]),
  };
};

/**
 * Sends the receipt + admin notification for an order whose payment has been
 * verified. It loads the order itself so the XPay path — which holds only an order
 * id by the time the notification is dispatched — does not have to carry rows
 * across the service boundary.
 *
 * A skip is logged rather than thrown: a receipt that cannot be addressed is a data
 * problem to fix, not a reason to fail a webhook that has already been applied.
 */
export const sendPaidOrderEmails = async (orderId: string): Promise<void> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: true,
      user: { select: { id: true, email: true, fullName: true } },
    },
  });

  if (!order) {
    logger.warn("Order receipt skipped — order not found", { orderId });
    return;
  }

  const { email: customerEmail, name: customerName } = resolveOrderRecipient(order);

  if (!customerEmail) {
    logger.warn("Order receipt skipped — no customer email on the order", {
      orderId: order.id,
      orderNumber: order.orderNumber,
    });
    return;
  }

  const orderEmailData = buildOrderReceiptData(order, { customerEmail, customerName });

  await sendOrderReceiptEmail(customerEmail, orderEmailData);
  logger.info(`Order confirmation email sent to customer for order ${order.id}`);

  await sendAdminOrderNotification(orderEmailData);
  logger.info(`Admin notification email sent for order ${order.id}`);
};
