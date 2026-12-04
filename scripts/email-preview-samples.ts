/** Made-up emails that show every building block. Phase 3 replaces them with the real templates. */

import {
  button,
  divider,
  heading,
  infoBox,
  keyValueRows,
  layout,
  orderItemsTable,
  paragraph,
  sectionTitle,
  totals,
  trackingBlock,
} from "../src/services/email/components.js";
import { html } from "../src/services/email/html.js";
import { siteUrl } from "../src/services/email/theme.js";

const items = [
  {
    name: "Hot Glue Sticks (Pack of 60 sticks)",
    quantity: 1,
    unitPrice: 2100,
    totalPrice: 2100,
    giftWrap: { fee: 200, message: "Happy birthday, Ayesha!\nFrom Sana" },
  },
  { name: "Osaka Tape", detail: "Colour: Red", quantity: 3, unitPrice: 120, totalPrice: 360 },
  {
    name: "Back to School Kit",
    detail: "Register 200 pages × 2, Blue pen × 4, Eraser × 2",
    quantity: 1,
    unitPrice: 1450,
    totalPrice: 1450,
  },
];

const sums = totals([
  { label: "Subtotal", amount: 3910 },
  { label: "Promo code", amount: 200, saving: true },
  { label: "Delivery", amount: 400 },
  { label: "Gift wrap", amount: 200 },
  { label: "Total", amount: 4310, strong: true },
]);

export const previewSamples = () => [
  {
    name: "order-confirmation",
    title: "Sample: order confirmation",
    html: layout({
      title: "Order Confirmation IBD-QK418",
      preheader: "We have your order. Total Rs. 4,310, cash on delivery.",
      body: html`${heading("Thank you for your order")}
      ${paragraph("Assalam o Alaikum Sana, we have received your order and will start preparing it.")}
      ${keyValueRows([
        ["Order", html`<strong>IBD-QK418</strong>`],
        ["Payment", "Cash on delivery"],
      ])}
      ${sectionTitle("Your items")} ${orderItemsTable(items)} ${sums}
      ${sectionTitle("Delivery address")}
      ${paragraph(html`Sana Ahmed<br />House 1, Test Street, Landhi<br />Karachi 75600<br />0300 1234567`)}
      ${button({ href: siteUrl("/track-order"), label: "Track your order" })}`,
    }),
  },
  {
    name: "order-shipped",
    title: "Sample: order shipped",
    html: layout({
      title: "Order Shipped IBD-QK418",
      preheader: "Your parcel is on its way.",
      body: html`${heading("Your order is on its way")}
      ${paragraph("We handed your parcel to the courier today.")}
      ${trackingBlock({ courierName: "TCS", trackingNumber: "779412345678", trackingUrl: "https://example.com/track/779412345678" })}
      ${paragraph("Standard delivery in Karachi takes 2–4 business days.", { muted: true })}
      ${button({ href: siteUrl("/track-order"), label: "Track your order" })}`,
    }),
  },
  {
    name: "notices",
    title: "Sample: the three kinds of notice",
    html: layout({
      title: "Notices",
      preheader: "Done, waiting and needs attention.",
      body: html`${heading("Notices")}
      ${infoBox({ tone: "sage", title: "Payment approved", body: "We have confirmed your payment." })}
      ${infoBox({ tone: "amber", title: "Checking your payment", body: "This usually takes a few hours during shop timings." })}
      ${infoBox({ tone: "clay", title: "We could not confirm your payment", body: "The receipt was not readable. Please upload a clear photo of it." })}
      ${divider()}
      ${paragraph("If something looks wrong, reply to this email or message us on WhatsApp.")}`,
      footerNote: "This is where the line about stopping reminder emails goes.",
    }),
  },
];
