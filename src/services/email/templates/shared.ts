/** What the customer emails share: their data shapes, links back to the site and the repeated parts. */

import type { Prisma } from "@prisma/client";
import { humanOrderNumber } from "../../../utils/order-number.js";
import { totals, type EmailItem, type TotalRow } from "../components.js";
import { html, type SafeHtml } from "../html.js";
import { siteUrl } from "../theme.js";

/** One email, ready to send */
export interface RenderedEmail {
  subject: string;
  html: string;
}

/** Gift wrap on one order line (spec 047) */
export interface GiftWrapLine {
  fee: number;
  message: string | null;
}

type Money = number | Prisma.Decimal;

/** Minimal order shape the order emails after checkout need */
export interface BankTransferEmailOrder {
  id: string;
  orderNumber: string;
  displayNumber?: string | null;
  total: Prisma.Decimal;
  userId?: string | null;
  user?: { email: string; fullName: string } | null;
  guestEmail?: string | null;
  items?: Array<{
    productName: string;
    variantName?: string | null;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    giftWrap?: GiftWrapLine | null;
  }>;
  subtotal?: Money;
  shippingCost?: Money;
  /** The promo code, spend deal or manual discount taken off `total` */
  discountAmount?: Money;
  spendDealName?: string | null;
  promoCodeId?: string | null;
  /** Sum of gift-wrap fees, included in `total` (spec 047) */
  giftWrapTotal?: Money;
}

export interface Recipient {
  customerEmail: string;
  customerName: string;
}

/**
 * Where a customer follows an order: the account's order list for a registered customer, the public tracking page,
 * with the number filled in, for a guest (who has no session, so the account page would only ask them to log in).
 */
export const orderLink = (order: {
  userId?: string | null | undefined;
  orderNumber: string;
  displayNumber?: string | null;
}): string =>
  order.userId
    ? siteUrl("/user/orders")
    : siteUrl(`/track-order?orderNumber=${encodeURIComponent(humanOrderNumber(order))}`);

export const greeting = (name: string): string =>
  !name || name === "Customer" ? "Hi there," : `Hi ${name},`;

/** A date and time as people in Karachi read them, wherever the server runs */
export const karachiDateTime = (date: Date): string =>
  date.toLocaleString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

export const toEmailItems = (items: NonNullable<BankTransferEmailOrder["items"]>): EmailItem[] =>
  items.map((item) => ({
    name: item.productName,
    detail: item.variantName,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    totalPrice: item.totalPrice,
    giftWrap: item.giftWrap,
  }));

export interface Amounts {
  subtotal?: Money | undefined;
  /** Absent when the order has no delivery figure: nothing is printed rather than a made-up zero */
  shippingCost?: Money | undefined;
  discountAmount?: Money | undefined;
  discountLabel?: string | undefined;
  giftWrapTotal?: Money | undefined;
  total: Money;
}

export const discountName = (order: {
  spendDealName?: string | null | undefined;
  promoCodeId?: string | null | undefined;
}): string => order.spendDealName || (order.promoCodeId ? "Promo code" : "Discount");

/** Subtotal, discount, delivery, gift wrap and total: the rows add up to what was charged */
export const orderTotals = (amounts: Amounts, totalLabel = "Total"): SafeHtml => {
  const rows: TotalRow[] = [];
  if (amounts.subtotal !== undefined)
    rows.push({ label: "Subtotal", amount: Number(amounts.subtotal) });
  if (Number(amounts.discountAmount) > 0) {
    rows.push({
      label: amounts.discountLabel ?? "Discount",
      amount: Number(amounts.discountAmount),
      saving: true,
    });
  }
  if (amounts.shippingCost !== undefined) {
    const cost = Number(amounts.shippingCost);
    rows.push({ label: "Delivery", amount: cost > 0 ? cost : "Free" });
  }
  if (Number(amounts.giftWrapTotal) > 0) {
    rows.push({ label: "Gift wrap", amount: Number(amounts.giftWrapTotal) });
  }
  rows.push({ label: totalLabel, amount: Number(amounts.total), strong: true });
  return totals(rows);
};

/** Address lines, empty ones left out */
export const addressBlock = (lines: ReadonlyArray<string | null | undefined>): SafeHtml => {
  const shown = lines.map((line) => line?.trim()).filter((line): line is string => Boolean(line));
  return html`${shown.map((line, i) => html`${i ? html`<br />` : ""}${line}`)}`;
};

export interface StoredAddress {
  fullName?: string;
  phoneNumber?: string;
  addressLine1?: string;
  addressLine2?: string | null;
  city?: string;
  postalCode?: string;
}

/** The delivery address as the database holds it (JSON text or already read) */
export const storedAddress = (
  value: StoredAddress | string | null | undefined,
): SafeHtml | null => {
  if (!value) return null;
  const address = typeof value === "string" ? (JSON.parse(value) as StoredAddress) : value;
  const lines = [
    address.fullName,
    address.addressLine1,
    address.addressLine2,
    `${address.city ?? ""} ${address.postalCode ?? ""}`,
    address.phoneNumber,
  ];
  return lines.some((line) => line?.trim()) ? addressBlock(lines) : null;
};
