import { humanOrderNumber } from "../../../utils/order-number.js";
import {
  button,
  heading,
  helpLine,
  layout,
  orderItemsTable,
  paragraph,
  sectionTitle,
  trackingBlock,
} from "../components.js";
import { html } from "../html.js";
import {
  greeting,
  orderLink,
  storedAddress,
  toEmailItems,
  type BankTransferEmailOrder,
  type Recipient,
  type RenderedEmail,
  type StoredAddress,
} from "./shared.js";

export const orderDeliveredEmail = (
  order: BankTransferEmailOrder & {
    shippingAddress?: StoredAddress | string | null;
    trackingNumber?: string | null;
    courierName?: string | null;
    trackingUrl?: string | null;
  },
  ctx: Recipient,
): RenderedEmail => {
  const number = humanOrderNumber(order);
  const subject = `Order Delivered — ${number}`;
  const address = storedAddress(order.shippingAddress);
  return {
    subject,
    html: layout({
      title: subject,
      preheader: `Your order ${number} has been delivered.`,
      body: html`${heading("Your order has been delivered")}
      ${paragraph(greeting(ctx.customerName))}
      ${paragraph(html`Your order <strong>${number}</strong> has been delivered. We hope you enjoy it!`)}
      ${order.items?.length ? html`${sectionTitle("Your items")} ${orderItemsTable(toEmailItems(order.items))}` : ""}
      ${
        order.trackingNumber || order.courierName
          ? trackingBlock({
              courierName: order.courierName ?? "Courier",
              trackingNumber: order.trackingNumber ?? "—",
              trackingUrl: order.trackingUrl,
            })
          : ""
      }
      ${address ? html`${sectionTitle("Delivered to")} ${paragraph(address)}` : ""}
      ${button({ href: orderLink(order), label: "View your order" })}
      ${helpLine("Is something missing or damaged?")}
      ${paragraph("Thank you for shopping with Iqbal Book Depot!")}`,
    }),
  };
};
