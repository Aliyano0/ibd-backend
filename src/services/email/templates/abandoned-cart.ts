import { button, heading, helpLine, layout, orderItemsTable, paragraph } from "../components.js";
import { html } from "../html.js";
import { siteUrl } from "../theme.js";
import { greeting, karachiDateTime, orderTotals, type RenderedEmail } from "./shared.js";

export interface SavedCartEmailData {
  customerName: string;
  resumeToken: string;
  items: Array<{ name: string; quantity: number; price: number; total?: number }>;
  subtotal?: number;
  /** Absent until a delivery option was chosen: the total then does not include delivery */
  shippingCost?: number | undefined;
  discountAmount?: number;
  discountLabel?: string | undefined;
  giftWrapTotal?: number;
  total: number;
  /** When the saved checkout, and so the link, stops working */
  expiresAt?: Date;
}

export const abandonedCartEmail = (data: SavedCartEmailData): RenderedEmail => {
  const subject = "Complete Your Order — Items Still in Your Cart!";
  const delivery = data.shippingCost !== undefined;
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "Your checkout is saved. Pick up where you left off.",
      body: html`${heading("Your checkout is saved")} ${paragraph(greeting(data.customerName))}
      ${paragraph("You started an order and these items are still waiting:")}
      ${orderItemsTable(
        data.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.price,
          totalPrice: item.total ?? item.price * item.quantity,
        })),
      )}
      ${orderTotals(data, delivery ? "Total" : "Total before delivery")}
      ${button({ href: siteUrl(`/checkout?resume=${encodeURIComponent(data.resumeToken)}`), label: "Complete your order" })}
      ${paragraph(
        html`The button takes you back to checkout with your details filled
        in.${
          data.expiresAt
            ? html` It works until <strong>${karachiDateTime(data.expiresAt)}</strong> (Karachi
                time).`
            : ""
        }
        Prices and stock are checked again when you open it.`,
      )}
      ${helpLine("Questions?")}`,
      footerNote:
        "You are getting this because a checkout was saved on our website with this email address.",
    }),
  };
};
