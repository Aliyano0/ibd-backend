import { button, heading, layout, paragraph } from "../components.js";
import { html } from "../html.js";
import { siteUrl } from "../theme.js";
import type { RenderedEmail } from "./shared.js";

/** The link lives as long as `VERIFICATION_TOKEN_EXPIRY` (auth.service.ts) */
export const verificationEmail = (token: string): RenderedEmail => {
  const subject = "Verify Your Email - Iqbal Book Depot";
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "Confirm your email address to finish creating your account.",
      body: html`${heading("Confirm your email address")}
      ${paragraph("Thank you for creating an account with Iqbal Book Depot. Press the button below to confirm your email address and finish signing up.")}
      ${button({ href: siteUrl(`/verify-email?token=${encodeURIComponent(token)}`), label: "Verify email address" })}
      ${paragraph("This link works for 24 hours.")}
      ${paragraph("If you did not create an account, you can ignore this email.", { muted: true })}`,
    }),
  };
};
