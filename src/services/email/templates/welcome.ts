import { button, heading, helpLine, layout, list, paragraph } from "../components.js";
import { html } from "../html.js";
import { siteUrl } from "../theme.js";
import type { RenderedEmail } from "./shared.js";

export const welcomeEmail = (fullName: string): RenderedEmail => {
  const subject = "Welcome to Iqbal Book Depot! 🎉";
  return {
    subject,
    html: layout({
      title: subject,
      preheader: "Your email is confirmed. Your account is ready.",
      body: html`${heading(`Welcome, ${fullName}!`)}
      ${paragraph("Your email address is confirmed and your account is ready. Now you can:")}
      ${list([
        "Shop for books and stationery",
        "Check out faster with your saved addresses",
        "See your orders and where they are",
        "Save items to your wishlist",
      ])}
      ${button({ href: siteUrl("/products"), label: "Start shopping" })}
      ${helpLine("Have a question?")}`,
    }),
  };
};
