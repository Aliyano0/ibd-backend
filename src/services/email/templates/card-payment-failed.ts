import { humanOrderNumber } from "../../../utils/order-number.js";
import { button, heading, helpLine, infoBox, layout, paragraph } from "../components.js";
import { html } from "../html.js";
import { greeting, orderLink, type Recipient, type RenderedEmail } from "./shared.js";

/** The order fields the online payment emails need: no items and no totals, so a richer shape cannot break them */
export interface XPayNotifyOrder {
  orderNumber: string;
  displayNumber?: string | null;
  userId?: string | null;
}

/**
 * Spec 041 §10: sent only on a final decline. The gateway's own words are never shown (§12.3 #5). The order page has
 * no "pay again" button, so the email asks the customer to get in touch.
 */
export const cardPaymentFailedEmail = (order: XPayNotifyOrder, ctx: Recipient): RenderedEmail => {
  const number = humanOrderNumber(order);
  const subject = `Payment could not be completed — Order ${number}`;
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "Your order is saved but not yet paid.",
      body: html`${heading("Your payment did not go through")}
      ${paragraph(greeting(ctx.customerName))}
      ${paragraph(html`We could not complete the online payment for order <strong>${number}</strong>, so it is not confirmed.`)}
      ${infoBox({
        tone: "amber",
        title: "Your order is saved",
        body: "Reply to this email or message us on WhatsApp and we will help you complete it.",
      })}
      ${button({ href: orderLink(order), label: "View your order" })}
      ${paragraph("If your bank shows a pending charge, it is normally released on its own within a few days.", { muted: true })}
      ${helpLine()}`,
    }),
  };
};
