/**
 * The look of every email (spec 062 §4.2), taken from the storefront. `email-theme.json` holds what the two share;
 * the storefront keeps a copy and a test that its own colours and shop details still match it (storefront spec 059).
 */

import shared from "./email-theme.json" with { type: "json" };

export const STORE = shared.store;

export const COLOR = {
  ...shared.colors,
  white: "#ffffff",
  /** Secondary text on white and cream */
  muted: "#4b5563",
  /** The storefront has no pale amber; this is the background of "waiting" notices */
  amberSoft: "#fbf3e4",
  /** Text on the navy-deep bands (the site uses white at 80% and 65%) */
  onDeep: "#d2d3dc",
  onDeepMuted: "#adafc2",
} as const;

// Gmail and Outlook for Windows ignore web fonts, so the fallbacks are what many readers see
export const FONT = {
  heading: `'${shared.fonts.heading}', Georgia, 'Times New Roman', serif`,
  body: `'${shared.fonts.body}', 'Helvetica Neue', Arial, sans-serif`,
} as const;

export const FONT_STYLESHEET =
  "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&family=Fraunces:wght@600&display=swap";

/** Read when an email is built, not when the process starts */
export const siteUrl = (path = ""): string =>
  `${(process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, "")}${path}`;

/**
 * The storefront's own logo file (1415 × 367, white background), shown 232 wide in the navy header. The owner will
 * supply a version drawn for a navy background; `EMAIL_LOGO_URL` points emails at it (spec 062 §10).
 */
export const logoUrl = (): string =>
  process.env.EMAIL_LOGO_URL || "https://iqbalbookdepot.com/ibd-logo-main.png";
