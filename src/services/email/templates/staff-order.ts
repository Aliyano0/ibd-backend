/** The shop's own notice of a new order: what to collect, whom to call, what to pack. */

import { humanOrderNumber } from "../../../utils/order-number.js";
import {
  button,
  heading,
  infoBox,
  keyValueRows,
  layout,
  link,
  list,
  orderItemsTable,
  paragraph,
  rupees,
  sectionTitle,
} from "../components.js";
import { html, type SafeHtml } from "../html.js";
import { siteUrl } from "../theme.js";
import { itemDetail, PAYMENT_METHODS, type OrderReceiptData } from "./order-receipt.js";
import { addressBlock, orderTotals, type RenderedEmail } from "./shared.js";

export interface ManualOrderNoticeData extends OrderReceiptData {
  channel?: string | null;
  /** Who entered it: the name, or the account id when there is no name */
  staffName?: string | null;
  /** Spec 054 §4.4: a received manual transfer is already paid, so there is nothing to verify */
  paymentReceived?: boolean;
  discountReason?: string | null;
}

/** Opens the order in the admin's order list (storefront `/admin/orders?order=`) */
export const adminOrderLink = (orderId: string): string =>
  siteUrl(`/admin/orders?order=${encodeURIComponent(orderId)}`);

const CHANNELS: Record<string, string> = {
  WHATSAPP: "WhatsApp",
  MESSENGER: "Messenger",
  PHONE: "Phone",
  IN_STORE: "In store",
  OTHER: "Other",
};

const phoneLink = (phone: string): SafeHtml => link(`tel:${phone.replace(/\s/g, "")}`, phone);
const mailLink = (email: string): SafeHtml => link(`mailto:${email}`, email);

const items = (order: OrderReceiptData): SafeHtml =>
  orderItemsTable(order.items.map((item) => ({ ...item, detail: itemDetail(item) })));

const address = (order: OrderReceiptData): SafeHtml => {
  const to = order.shippingAddress;
  return addressBlock([
    to.fullName,
    to.phoneNumber,
    to.addressLine1,
    to.addressLine2,
    `${to.city} ${to.postalCode}`,
    to.country,
  ]);
};

/** What the notice says about money: only cash on delivery, or an unconfirmed transfer, leaves anything to do */
const payment = (order: OrderReceiptData & { paymentReceived?: boolean }, manual: boolean) => {
  const amount = rupees(order.total);
  if (order.paymentMethod === "COD") {
    return { due: true, tone: "amber" as const, text: `Cash on delivery: collect ${amount}.` };
  }
  if (order.paymentMethod === "BANK_TRANSFER") {
    if (!manual) {
      return { due: false, tone: "sage" as const, text: `Bank transfer of ${amount}, verified.` };
    }
    return order.paymentReceived
      ? {
          due: false,
          tone: "sage" as const,
          text: `Bank transfer of ${amount}, already marked received: no verification needed.`,
        }
      : {
          due: true,
          tone: "amber" as const,
          text: `Bank transfer of ${amount}: verify the payment once proof is received.`,
        };
  }
  return { due: false, tone: "sage" as const, text: `Paid online: ${amount}.` };
};

const nextSteps = (order: OrderReceiptData, collect: boolean): string[] => [
  "Check that every item is in stock",
  `Call the customer on ${order.shippingAddress.phoneNumber} to confirm`,
  "Confirm the order in the admin panel",
  "Pack the items",
  "Mark the order shipped when it leaves",
  collect ? "Mark it delivered once the cash is collected" : "Mark it delivered once completed",
];

const body = (
  order: OrderReceiptData,
  parts: {
    title: string;
    money: ReturnType<typeof payment>;
    rows: Array<[string, SafeHtml | string]>;
  },
): SafeHtml => {
  const number = humanOrderNumber(order);
  const cash = order.paymentMethod === "COD";
  const count = order.items.reduce((sum, item) => sum + item.quantity, 0);
  return html`${heading(`${parts.title} ${number}`)}
  ${infoBox({ tone: parts.money.tone, body: parts.money.text })}
  ${keyValueRows([
    ...parts.rows,
    ["Received", order.orderDate],
    ["Customer", order.customerName],
    ["Phone", phoneLink(order.shippingAddress.phoneNumber)],
    [
      "Email",
      order.customerEmail
        ? mailLink(order.customerEmail)
        : "No email provided (customer updates will come from the shop directly)",
    ],
    ["Payment", PAYMENT_METHODS[order.paymentMethod] ?? order.paymentMethod],
    ["Items", String(count)],
  ])}
  ${button({ href: adminOrderLink(order.orderId), label: "Open the order" })}
  ${sectionTitle("Items to pack")} ${items(order)}
  ${orderTotals(order, cash ? "Total to collect" : "Total")} ${sectionTitle("Delivery address")}
  ${paragraph(address(order))} ${sectionTitle("Next steps")} ${list(nextSteps(order, cash))}`;
};

export const newOrderNotice = (order: OrderReceiptData): RenderedEmail => {
  const number = humanOrderNumber(order);
  const subject = `🚨 NEW ORDER ${number} - Action Required`;
  const money = payment(order, false);
  return {
    subject,
    html: layout({
      audience: "staff",
      title: subject,
      preheader: money.text,
      body: body(order, {
        title: "New order",
        money,
        rows: [
          ["Customer type", order.userId ? "Registered customer" : "Guest order"],
          ...(order.userId ? [["Customer ID", order.userId] as [string, string]] : []),
        ],
      }),
    }),
  };
};

/** Spec 054 §4.5: staff-entered orders always say "manual" and name the channel */
export const manualOrderNotice = (order: ManualOrderNoticeData): RenderedEmail => {
  const number = humanOrderNumber(order);
  const channel = order.channel ? `via ${order.channel}` : "";
  const subject = `📋 NEW MANUAL ORDER ${number}${channel ? ` - ${channel}` : ""}`;
  const money = payment(order, true);
  return {
    subject,
    html: layout({
      audience: "staff",
      title: subject,
      preheader: money.text,
      body: body(order, {
        title: "New manual order",
        money,
        rows: [
          [
            "Source",
            order.channel
              ? `Manual order via ${CHANNELS[order.channel] ?? order.channel}`
              : "Manual order",
          ],
          ["Entered by", order.staffName || "unknown"],
          ...(order.discountReason
            ? [["Discount reason", order.discountReason] as [string, string]]
            : []),
        ],
      }),
    }),
  };
};
