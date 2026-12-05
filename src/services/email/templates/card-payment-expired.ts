import { humanOrderNumber } from "../../../utils/order-number.js";
import { button, heading, helpLine, layout, paragraph } from "../components.js";
import { html } from "../html.js";
import { siteUrl } from "../theme.js";
import type { XPayNotifyOrder } from "./card-payment-failed.js";
import { greeting, type Recipient, type RenderedEmail } from "./shared.js";

/**
 * Spec 041 §10. The sweep that sends this has cancelled the order and released its stock, and a cancelled order cannot
 * be paid, so the email says so and points back at the shop.
 */
export const cardPaymentExpiredEmail = (order: XPayNotifyOrder, ctx: Recipient): RenderedEmail => {
  const number = humanOrderNumber(order);
  const subject = `Your order ${number} was cancelled — payment not completed`;
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "The payment was not completed, so the order was cancelled.",
      body: html`${heading("Your order was not completed")} ${paragraph(greeting(ctx.customerName))}
      ${paragraph(html`The online payment for order <strong>${number}</strong> was not completed, so we have cancelled the order and returned the items to stock.`)}
      ${paragraph("Nothing was charged for this order. If you still want these items, you can order them again:")}
      ${button({ href: siteUrl("/products"), label: "Browse the store" })}
      ${paragraph("An item may sell out before you come back. We are sorry for the trouble.", { muted: true })}
      ${helpLine()}`,
    }),
  };
};
