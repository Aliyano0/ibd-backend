import { humanOrderNumber } from "../../../utils/order-number.js";
import {
  button,
  heading,
  helpLine,
  infoBox,
  layout,
  list,
  paragraph,
  sectionTitle,
} from "../components.js";
import { html, multiline } from "../html.js";
import {
  greeting,
  orderLink,
  type BankTransferEmailOrder,
  type Recipient,
  type RenderedEmail,
} from "./shared.js";

/** A manual order never had a receipt uploaded by the customer (spec 054 §4.4): `allowReceiptUpload: false` */
export const paymentRejectedEmail = (
  order: BankTransferEmailOrder,
  rejectedReason: string | null | undefined,
  ctx: Recipient & { allowReceiptUpload?: boolean },
): RenderedEmail => {
  const upload = ctx.allowReceiptUpload ?? true;
  const number = humanOrderNumber(order);
  const subject = `Action Required — Payment for Order ${number} Could Not Be Confirmed`;
  const reason =
    rejectedReason ||
    (upload ? "The receipt could not be verified." : "The payment could not be confirmed.");
  return {
    subject,
    html: layout({
      title: subject,
      preheader: upload
        ? "Please upload a new payment receipt."
        : "Please contact us about your payment.",
      body: html`${heading(upload ? "We could not verify your payment" : "We could not confirm your payment")}
      ${paragraph(greeting(ctx.customerName))}
      ${paragraph(
        upload
          ? html`We could not verify the payment for your order <strong>${number}</strong>.`
          : html`There was a problem confirming the payment for your order
              <strong>${number}</strong>.`,
      )}
      ${infoBox({ tone: "clay", title: "Reason", body: multiline(reason) })}
      ${sectionTitle("What to do now")}
      ${list(
        upload
          ? [
              "Check the reason above",
              "Upload a new, clear photo or PDF of your receipt from your order page",
              "Or reply to this email and we will help",
            ]
          : [
              "Check the reason above",
              "Reply to this email or message us, so we can check the payment with you",
            ],
      )}
      ${button({ href: orderLink(order), label: upload ? "Upload a new receipt" : "View order status" })}
      ${helpLine()}`,
    }),
  };
};
