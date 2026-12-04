import { button, heading, helpLine, infoBox, layout, paragraph } from "../components.js";
import { html } from "../html.js";
import { siteUrl } from "../theme.js";
import type { RenderedEmail } from "./shared.js";

/** The link lives as long as `PASSWORD_RESET_TOKEN_EXPIRY` (auth.service.ts) */
export const passwordResetEmail = (token: string): RenderedEmail => {
  const subject = "Reset Your Password - Iqbal Book Depot";
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "Choose a new password. The link works for 1 hour.",
      body: html`${heading("Reset your password")}
      ${paragraph("We were asked to reset the password of your Iqbal Book Depot account. Press the button below to choose a new one.")}
      ${button({ href: siteUrl(`/reset-password?token=${encodeURIComponent(token)}`), label: "Reset password" })}
      ${infoBox({ tone: "amber", body: "This link works for 1 hour." })}
      ${paragraph("If you did not ask for this, ignore this email: your password stays as it is.", { muted: true })}
      ${helpLine("Worried about your account?")}`,
    }),
  };
};
