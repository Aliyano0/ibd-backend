import { humanOrderNumber } from "../../../utils/order-number.js";
import {
  button,
  heading,
  helpLine,
  infoBox,
  layout,
  list,
  orderItemsTable,
  paragraph,
  sectionTitle,
} from "../components.js";
import { html } from "../html.js";
import {
  discountName,
  greeting,
  orderLink,
  orderTotals,
  toEmailItems,
  type BankTransferEmailOrder,
  type Recipient,
  type RenderedEmail,
} from "./shared.js";

export const ACCOUNT_LABELS: Record<string, string> = {
  bank: "Bank Transfer",
  easypaisa: "Easypaisa",
  jazzcash: "JazzCash",
  nayapay: "Nayapay",
};

/**
 * Receipt-independent copy for manual orders (spec 054 §4.5). A manual bank transfer is entered by
 * the shop, so the customer never uploaded a receipt — telling them "we received your receipt" would
 * be false. The web path keeps the receipt wording.
 */
export const pendingVerificationMessage = (
  accountLabel: string,
  receiptExpected: boolean,
): string =>
  receiptExpected
    ? `We've received your ${accountLabel} payment receipt. Our team will verify your payment within 24 hours.`
    : `We've recorded your ${accountLabel} payment details for this order. Our team will confirm your payment within 24 hours.`;

export const pendingVerificationNextSteps = (receiptExpected: boolean): string[] =>
  receiptExpected
    ? [
        "Our team verifies your payment receipt",
        "You'll receive an order confirmation email once verified",
        "Track your order status anytime using the button below",
      ]
    : [
        "Our team confirms your payment",
        "You'll receive an order confirmation email once confirmed",
        "Track your order status anytime using the button below",
      ];

export const pendingVerificationEmail = (
  order: BankTransferEmailOrder,
  ctx: Recipient & { accountUsed: string | null; receiptExpected?: boolean },
): RenderedEmail => {
  const receiptExpected = ctx.receiptExpected ?? true;
  const account = ACCOUNT_LABELS[ctx.accountUsed ?? ""] ?? "Bank Transfer";
  const number = humanOrderNumber(order);
  const subject = `Order ${number} Received — Payment Verification Pending`;
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "We have your order and will check your payment within 24 hours.",
      body: html`${heading("Order received — we are checking your payment")}
      ${paragraph(greeting(ctx.customerName))}
      ${paragraph(html`Thank you for your order <strong>${number}</strong>.`)}
      ${infoBox({ tone: "amber", body: pendingVerificationMessage(account, receiptExpected) })}
      ${sectionTitle("Your items")}
      ${order.items?.length ? orderItemsTable(toEmailItems(order.items)) : paragraph("(Order items unavailable)")}
      ${orderTotals({ ...order, discountLabel: discountName(order) }, "Order total")}
      ${sectionTitle("What happens next")} ${list(pendingVerificationNextSteps(receiptExpected))}
      ${button({ href: orderLink(order), label: "View order status" })} ${helpLine()}`,
    }),
  };
};
