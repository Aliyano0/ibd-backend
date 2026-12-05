import { button, heading, layout, list, paragraph } from "../components.js";
import { html } from "../html.js";
import { siteUrl } from "../theme.js";
import { greeting, type RenderedEmail } from "./shared.js";

const SHOWN = 10;

/** Spec 056 §5. Deliberately says nothing about moderation: reviews are checked before they appear. */
export const reviewInviteEmail = (args: {
  firstName: string;
  products: string[];
  token: string;
  expiresAt: Date;
}): RenderedEmail => {
  const subject = "Tell us about your order";
  const expires = args.expiresAt.toLocaleDateString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const more = args.products.length - SHOWN;
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "Your private link to review what you bought.",
      body: html`${heading("How was your order?")} ${paragraph(greeting(args.firstName))}
      ${paragraph("Thank you for shopping with us. If you have a moment, tell us what you thought of:")}
      ${list([...args.products.slice(0, SHOWN), ...(more > 0 ? [`and ${more} more`] : [])])}
      ${button({ href: siteUrl(`/review/${encodeURIComponent(args.token)}`), label: "Write a review" })}
      ${paragraph(html`This private link is only for your order. It stops working on <strong>${expires}</strong>.`)}
      ${paragraph("If you have already written a review, there is nothing more to do.", { muted: true })}`,
    }),
  };
};
