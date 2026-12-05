import { humanOrderNumber } from "../../../utils/order-number.js";
import { button, heading, keyValueRows, layout, link, paragraph, rupees } from "../components.js";
import { html, safeUrl } from "../html.js";
import { COLOR, siteUrl } from "../theme.js";
import { ACCOUNT_LABELS } from "./pending-verification.js";
import type { BankTransferEmailOrder, Recipient, RenderedEmail } from "./shared.js";

/** `receiptUrl` is a signed address that stops working after 24 hours; a PDF is linked, a picture is also shown */
export const paymentReceiptNotice = (
  order: BankTransferEmailOrder,
  receipt: { url: string; isPdf: boolean },
  ctx: Recipient & { accountUsed: string | null },
): RenderedEmail => {
  const number = humanOrderNumber(order);
  const amount = rupees(Number(order.total));
  const subject = `Payment Receipt — Order ${number} (${amount})`;
  return {
    subject,
    html: layout({
      audience: "staff",
      title: subject,
      preheader: `${ctx.customerName} sent a receipt for ${amount}.`,
      body: html`${heading(`Payment receipt to check: ${number}`)}
      ${keyValueRows([
        ["Customer", ctx.customerName],
        ["Email", ctx.customerEmail],
        ["Account", ACCOUNT_LABELS[ctx.accountUsed ?? ""] ?? "Bank Transfer"],
        ["Order total", html`<strong>${amount}</strong>`],
      ])}
      ${button({ href: siteUrl("/admin/payment-verification"), label: "Check the payment" })}
      ${paragraph(link(receipt.url, receipt.isPdf ? "Open the receipt (PDF)" : "Open the receipt"))}
      ${
        receipt.isPdf
          ? ""
          : html`<img
              src="${safeUrl(receipt.url)}"
              alt="Payment receipt"
              width="400"
              style="display:block;width:100%;max-width:400px;height:auto;margin:0 0 14px;border:1px solid ${COLOR.border};border-radius:8px;"
            />`
      }
      ${paragraph("The receipt link works for 24 hours.", { muted: true })}`,
    }),
  };
};
