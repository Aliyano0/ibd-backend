import { humanOrderNumber } from "../../../utils/order-number.js";
import {
  button,
  heading,
  helpLine,
  keyValueRows,
  layout,
  orderItemsTable,
  paragraph,
  rupees,
  sectionTitle,
} from "../components.js";
import { html } from "../html.js";
import {
  addressBlock,
  greeting,
  orderLink,
  orderTotals,
  type GiftWrapLine,
  type RenderedEmail,
} from "./shared.js";

export interface OrderReceiptData {
  orderId: string;
  /** Long unguessable reference — used in links only. */
  orderNumber: string;
  /** Short customer-facing number "IBD-QK418" (spec 046) — what is shown in the email. */
  displayNumber?: string | null;
  orderDate: string;
  customerName: string;
  customerEmail: string;
  userId?: string;
  items: Array<{
    name: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    variantName?: string | null;
    variantAttributes?: Record<string, string> | null;
    /** Gift wrap on this line (spec 047): the fee charged and the printed message, if any */
    giftWrap?: GiftWrapLine | null;
  }>;
  subtotal: number;
  /** Sum of the gift-wrap fees — part of `total`, shown on its own row (spec 047) */
  giftWrapTotal?: number;
  /**
   * What the customer was actually charged for delivery (order.shippingCost). Optional because the two callers build
   * it from a structural source, and an absent value must print nothing rather than a made-up zero.
   */
  shippingCost?: number;
  /** The promo code, spend deal or manual discount taken off the total, and what to call it */
  discountAmount?: number;
  discountLabel?: string;
  total: number;
  paymentMethod: string;
  shippingAddress: {
    fullName: string;
    phoneNumber: string;
    addressLine1: string;
    addressLine2?: string | undefined;
    city: string;
    postalCode: string;
    country: string;
  };
}

export const PAYMENT_METHODS: Record<string, string> = {
  COD: "Cash on delivery",
  BANK_TRANSFER: "Bank transfer",
  XPAY_ONLINE: "Online payment",
};

/** The chosen option (its name, plus any attribute the name does not already say) and the SKU */
export const itemDetail = (item: OrderReceiptData["items"][number]): string => {
  const named = (item.variantName ?? "").toLowerCase();
  const attributes = Object.entries(item.variantAttributes ?? {})
    .filter(([, value]) => !named.includes(value.toLowerCase()))
    .map(([key, value]) => `${key}: ${value}`);
  const option = [item.variantName, ...attributes].filter(Boolean).join(" · ");
  return [option, item.sku ? `SKU: ${item.sku}` : ""].filter(Boolean).join(" · ");
};

export const orderReceiptEmail = (order: OrderReceiptData): RenderedEmail => {
  const number = humanOrderNumber(order);
  const subject = `Order Confirmation ${number} - Iqbal Book Depot`;
  const address = order.shippingAddress;
  return {
    subject,
    html: layout({
      title: subject,
      preheader: `We have your order ${number}. Total ${rupees(order.total)}.`,
      body: html`${heading("Thank you for your order")} ${paragraph(greeting(order.customerName))}
      ${paragraph("We have received your order and will start preparing it. We will email you again when it ships.")}
      ${keyValueRows([
        ["Order", html`<strong>${number}</strong>`],
        ["Placed on", order.orderDate],
        ["Payment", PAYMENT_METHODS[order.paymentMethod] ?? order.paymentMethod],
        ["Email", order.customerEmail],
      ])}
      ${sectionTitle("Your items")}
      ${orderItemsTable(order.items.map((item) => ({ ...item, detail: itemDetail(item) })))}
      ${orderTotals(order)} ${sectionTitle("Delivery address")}
      ${paragraph(
        addressBlock([
          address.fullName,
          address.phoneNumber,
          address.addressLine1,
          address.addressLine2,
          `${address.city} ${address.postalCode}`,
          address.country,
        ]),
      )}
      ${button({ href: orderLink({ ...order, userId: order.userId || null }), label: "View your order" })}
      ${helpLine("Questions about your order?")}`,
    }),
  };
};
