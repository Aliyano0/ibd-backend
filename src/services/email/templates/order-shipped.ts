import { humanOrderNumber } from "../../../utils/order-number.js";
import { button, heading, helpLine, layout, paragraph, trackingBlock } from "../components.js";
import { html } from "../html.js";
import {
  greeting,
  orderLink,
  type BankTransferEmailOrder,
  type Recipient,
  type RenderedEmail,
} from "./shared.js";

export interface ShipmentEmailDetails {
  courierName: string;
  trackingNumber: string;
  trackingUrl?: string | null | undefined;
}

export const orderShippedEmail = (
  order: BankTransferEmailOrder,
  shipment: ShipmentEmailDetails,
  ctx: Recipient,
): RenderedEmail => {
  const number = humanOrderNumber(order);
  const subject = `Order Shipped — ${number}`;
  return {
    subject,
    html: layout({
      title: subject,
      preheader: `Your order ${number} is on its way with ${shipment.courierName}.`,
      body: html`${heading("Your order is on its way")} ${paragraph(greeting(ctx.customerName))}
      ${paragraph(html`Your order <strong>${number}</strong> has been shipped.`)}
      ${trackingBlock(shipment)} ${button({ href: orderLink(order), label: "Track your order" })}
      ${paragraph("Thank you for shopping with Iqbal Book Depot!")}
      ${helpLine("Does something look wrong?")}`,
    }),
  };
};
