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
  storedAddress,
  toEmailItems,
  type BankTransferEmailOrder,
  type Recipient,
  type RenderedEmail,
  type StoredAddress,
} from "./shared.js";

/** The full order confirmation of a bank transfer order: its checkout-time receipt is held back until now */
export const paymentApprovedEmail = (
  order: BankTransferEmailOrder & { shippingAddress?: StoredAddress | string | null },
  ctx: Recipient,
): RenderedEmail => {
  const number = humanOrderNumber(order);
  const subject = `Order Confirmed — ${number} (Payment Verified)`;
  const address = storedAddress(order.shippingAddress);
  return {
    subject,
    html: layout({
      title: subject,
      preheader: `Your payment for order ${number} is verified.`,
      body: html`${heading("Payment verified — your order is confirmed")}
      ${paragraph(greeting(ctx.customerName))}
      ${infoBox({ tone: "sage", body: html`We have verified your payment for order <strong>${number}</strong>.` })}
      ${order.items?.length ? html`${sectionTitle("Your items")} ${orderItemsTable(toEmailItems(order.items))}` : ""}
      ${orderTotals({ ...order, discountLabel: discountName(order) }, "Total paid")}
      ${address ? html`${sectionTitle("Delivery address")} ${paragraph(address)}` : ""}
      ${sectionTitle("What happens next")}
      ${list([
        "We prepare your order",
        "We email you when it ships, with the tracking details",
        "You can follow your order any time with the button below",
      ])}
      ${button({ href: orderLink(order), label: "Track your order" })}
      ${paragraph("Thank you for shopping with Iqbal Book Depot!")} ${helpLine()}`,
    }),
  };
};
