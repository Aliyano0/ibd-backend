import { humanOrderNumber } from "../../../utils/order-number.js";
import { button, heading, infoBox, keyValueRows, layout, paragraph } from "../components.js";
import { html } from "../html.js";
import type { RenderedEmail } from "./shared.js";
import { adminOrderLink } from "./staff-order.js";

export interface AmountMismatchDetails {
  orderId: string;
  orderNumber: string;
  displayNumber?: string | null;
  /** The request reference the customer is also shown (spec 041 §12.5 / D2) */
  reference: string;
  paymentIntentId: string | null;
  reportedAmount: string | number | null;
  expectedAmount: string | number | null;
  currency: string | null;
}

export const amountMismatchNotice = (details: AmountMismatchDetails): RenderedEmail => {
  const number = humanOrderNumber(details);
  const subject = `⚠️ Amount mismatch — order ${number} held for review (ref ${details.reference})`;
  return {
    subject,
    html: layout({
      audience: "staff",
      title: subject,
      preheader: "The customer was charged an amount that does not match the order.",
      body: html`${heading("Amount mismatch: order held for review")}
      ${infoBox({
        tone: "clay",
        body: html`A confirmed online payment arrived for order <strong>${number}</strong>, but the
          amount is not the amount we asked for. The money has moved and the order has
          <strong>not</strong> been fulfilled or restocked. Someone needs to decide: refund, or
          fulfil after checking the amount.`,
      })}
      ${keyValueRows([
        ["Order", number],
        [
          "Gateway reported",
          `${String(details.reportedAmount ?? "unknown")} ${details.currency ?? ""}`.trim(),
        ],
        ["We sent", String(details.expectedAmount ?? "unknown")],
        ["PaymentIntent", details.paymentIntentId ?? "unknown"],
        ["Reference", details.reference],
      ])}
      ${button({ href: adminOrderLink(details.orderId), label: "Open the order" })}
      ${paragraph("The customer's failure screen shows the same reference.", { muted: true })}`,
    }),
  };
};
