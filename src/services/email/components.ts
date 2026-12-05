/**
 * The building blocks of every email (spec 062 §4.2). Tables for Outlook, every style inline, no `<style>` block.
 */

import { html, multiline, safeUrl, type HtmlValue, type SafeHtml } from "./html.js";
import { COLOR, FONT, FONT_STYLESHEET, STORE, logoUrl, siteUrl } from "./theme.js";

export const rupees = (amount: number): string =>
  `Rs. ${amount.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

const TEXT = `font-family:${FONT.body};font-size:15px;line-height:1.6;`;
const TABLE = html`role="presentation" cellpadding="0" cellspacing="0" border="0"`;

export const heading = (text: string): SafeHtml =>
  html`<h1
    style="margin:0 0 16px;font-family:${FONT.heading};font-size:22px;line-height:1.3;font-weight:600;color:${COLOR.dark};"
  >
    ${text}
  </h1>`;

/** A small capital title over a part of an email, like the site's order screen */
export const sectionTitle = (text: string): SafeHtml =>
  html`<h2
    style="margin:24px 0 8px;font-family:${FONT.body};font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:${COLOR.muted};word-break:break-word;"
  >
    ${text}
  </h2>`;

export const paragraph = (content: HtmlValue, options: { muted?: boolean } = {}): SafeHtml =>
  html`<p style="margin:0 0 14px;${TEXT}color:${options.muted ? COLOR.muted : COLOR.dark};">
    ${content}
  </p>`;

/** A bulleted list; a table keeps the bullets where Outlook puts them */
export const list = (items: readonly HtmlValue[]): SafeHtml =>
  html`<table ${TABLE} width="100%" style="margin:0 0 14px;">
    ${items.map(
      (item) =>
        html`<tr>
          <td valign="top" width="18" style="${TEXT}color:${COLOR.navy};">•</td>
          <td valign="top" style="${TEXT}color:${COLOR.dark};word-break:break-word;">${item}</td>
        </tr>`,
    )}
  </table>`;

export const link = (href: string, label: string, color: string = COLOR.navy): SafeHtml =>
  html`<a
    href="${safeUrl(href)}"
    rel="noopener noreferrer"
    style="color:${color};text-decoration:underline;"
    >${label}</a
  >`;

const buttonTable = (href: string, label: string, background: string): SafeHtml =>
  html`<table ${TABLE} style="margin:0;">
    <tr>
      <td bgcolor="${background}" style="border-radius:12px;background-color:${background};">
        <a
          href="${safeUrl(href)}"
          style="display:inline-block;padding:12px 20px;font-family:${FONT.body};font-size:14px;font-weight:700;color:${COLOR.white};text-decoration:none;border-radius:12px;"
          >${label}</a
        >
      </td>
    </tr>
  </table>`;

/** A button, with its address written underneath for readers whose mail app hides buttons */
export const button = (options: { href: string; label: string }): SafeHtml =>
  html`<div style="margin:22px 0;">
    ${buttonTable(options.href, options.label, COLOR.navy)}<!--text-skip-->
    <p
      style="margin:10px 0 0;font-family:${FONT.body};font-size:12px;line-height:1.5;color:${COLOR.muted};word-break:break-all;"
    >
      Button not working? Open this address:<br />${link(options.href, options.href, COLOR.muted)}
    </p>
    <!--/text-skip-->
  </div>`;

const TONES = {
  sage: { background: COLOR["sage-soft"], bar: COLOR.sage },
  amber: { background: COLOR.amberSoft, bar: COLOR.amber },
  clay: { background: COLOR["clay-soft"], bar: COLOR.clay },
} as const;

/** sage: done well; amber: waiting; clay: needs attention */
export const infoBox = (options: {
  tone: keyof typeof TONES;
  title?: string;
  body: HtmlValue;
}): SafeHtml => {
  const tone = TONES[options.tone];
  return html`<table ${TABLE} width="100%" style="margin:16px 0;">
    <tr>
      <td
        style="background-color:${tone.background};border-left:4px solid ${tone.bar};border-radius:8px;padding:14px 16px;${TEXT}color:${COLOR.dark};"
      >
        ${options.title ? html`<strong style="display:block;margin-bottom:4px;">${options.title}</strong>` : ""}
        ${options.body}
      </td>
    </tr>
  </table>`;
};

export const keyValueRows = (rows: ReadonlyArray<readonly [string, HtmlValue]>): SafeHtml =>
  html`<table ${TABLE} width="100%" style="margin:12px 0;">
    ${rows.map(
      ([label, value]) =>
        html`<tr>
          <td
            valign="top"
            style="padding:4px 12px 4px 0;${TEXT}color:${COLOR.muted};white-space:nowrap;"
          >
            ${label}
          </td>
          <td valign="top" style="padding:4px 0;${TEXT}color:${COLOR.dark};word-break:break-word;">
            ${value}
          </td>
        </tr>`,
    )}
  </table>`;

export interface EmailItem {
  name: string;
  /** The size or colour, or a kit's parts */
  detail?: string | null | undefined;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  giftWrap?: { fee: number; message?: string | null } | null | undefined;
}

const itemDetail = (item: EmailItem): SafeHtml => {
  const small = `display:block;font-size:13px;line-height:1.5;color:${COLOR.muted};`;
  const wrap = item.giftWrap;
  return html`<strong>${item.name}</strong>
    ${item.detail ? html`<span style="${small}">${item.detail}</span>` : ""}
    <span style="${small}">${item.quantity} × ${rupees(item.unitPrice)}</span>
    ${
      wrap
        ? html`<span
            style="display:block;font-size:13px;line-height:1.5;color:${COLOR["clay-dark"]};"
          >
            Gift wrap
            +${rupees(wrap.fee)}${wrap.message ? html`<br />Message: “${multiline(wrap.message)}”` : ""}
          </span>`
        : ""
    }`;
};

/** Two columns, so it fits a phone: what and how many on the left, the line's total on the right */
export const orderItemsTable = (items: readonly EmailItem[]): SafeHtml =>
  html`<table ${TABLE} width="100%" style="margin:8px 0;border-top:1px solid ${COLOR.border};">
    ${items.map(
      (item) =>
        html`<tr>
          <td
            valign="top"
            style="padding:12px 12px 12px 0;border-bottom:1px solid ${COLOR.border};${TEXT}color:${COLOR.dark};word-break:break-word;"
          >
            ${itemDetail(item)}
          </td>
          <td
            valign="top"
            align="right"
            style="padding:12px 0;border-bottom:1px solid ${COLOR.border};${TEXT}color:${COLOR.dark};font-weight:700;white-space:nowrap;"
          >
            ${rupees(item.totalPrice)}
          </td>
        </tr>`,
    )}
  </table>`;

export interface TotalRow {
  label: string;
  /** A number is shown as money; text as it is ("Free") */
  amount: number | string;
  /** The final total */
  strong?: boolean;
  /** A saving */
  saving?: boolean;
}

export const totals = (rows: readonly TotalRow[]): SafeHtml =>
  html`<table ${TABLE} width="100%" style="margin:8px 0 16px;">
    ${rows.map((row) => {
      const size = row.strong ? "font-size:18px;font-weight:700;" : "";
      const color = row.saving ? COLOR.sage : row.strong ? COLOR.navy : COLOR.dark;
      const edge = row.strong ? `border-top:1px solid ${COLOR.border};padding-top:10px;` : "";
      const value = typeof row.amount === "number" ? rupees(row.amount) : row.amount;
      return html`<tr>
        <td
          style="padding:3px 12px 3px 0;${edge}${TEXT}${size}color:${row.strong ? COLOR.dark : COLOR.muted};"
        >
          ${row.label}
        </td>
        <td
          align="right"
          style="padding:3px 0;${edge}${TEXT}${size}color:${color};white-space:nowrap;"
        >
          ${row.saving ? "−" : ""}${value}
        </td>
      </tr>`;
    })}
  </table>`;

export const divider = (): SafeHtml =>
  html`<div style="margin:20px 0;border-top:1px solid ${COLOR.border};font-size:0;line-height:0;">
    &nbsp;
  </div>`;

/** Courier details (spec 055 §6). Only an https address becomes a link */
export const trackingBlock = (shipment: {
  courierName: string;
  trackingNumber: string;
  trackingUrl?: string | null | undefined;
}): SafeHtml => {
  const url = shipment.trackingUrl;
  return infoBox({
    tone: "sage",
    body: html`Courier: <strong>${shipment.courierName}</strong><br />
      Tracking number:
      <strong style="word-break:break-all;">${shipment.trackingNumber}</strong>
      ${url && /^https:\/\/\S+$/i.test(url) ? html`<br />${link(url, "Track parcel")}` : ""}`,
  });
};

/** Replies reach the shop (spec 062 §7, question 5), so emails invite them */
export const helpLine = (lead = "Need help?"): SafeHtml =>
  paragraph(
    html`${lead} Reply to this email or
    ${link(`https://wa.me/${STORE.whatsappNumber}`, "message us on WhatsApp")}.`,
    { muted: true },
  );

const footer = (note: HtmlValue): SafeHtml => {
  const line = `margin:0 0 10px;font-family:${FONT.body};font-size:14px;line-height:1.6;color:${COLOR.onDeep};`;
  const small = `margin:14px 0 0;font-family:${FONT.body};font-size:12px;line-height:1.6;color:${COLOR.onDeepMuted};`;
  const white = (href: string, label: string) => link(href, label, COLOR.onDeep);
  // A link's words stay together; the list wraps between links
  const item = (href: string, label: string) =>
    html`<span style="white-space:nowrap;">${white(href, label)}</span>`;
  return html`<tr>
    <td
      bgcolor="${COLOR["navy-deep"]}"
      style="background-color:${COLOR["navy-deep"]};padding:28px 24px;"
    >
      <p
        style="margin:0 0 12px;font-family:${FONT.heading};font-size:17px;font-weight:600;color:${COLOR.white};"
      >
        Visit or call us
      </p>
      <p style="${line}">
        ${STORE.addressLines.map((text, i) => html`${i ? html`<br />` : ""}${text}`)}
      </p>
      <p style="${line}">${STORE.hours.map((text, i) => html`${i ? html`<br />` : ""}${text}`)}</p>
      <p style="${line}">
        Phone: ${white(`tel:${STORE.phoneTel}`, STORE.phoneDisplay)}<br />
        Email: ${white(`mailto:${STORE.email}`, STORE.email)}
      </p>
      <div style="margin:16px 0;">
        ${buttonTable(`https://wa.me/${STORE.whatsappNumber}`, "Chat on WhatsApp", COLOR.whatsapp)}
      </div>
      <p style="${line}">
        ${item(siteUrl("/track-order"), "Track your order")} &nbsp;·&nbsp;
        ${item(siteUrl("/shipping-and-returns"), "Shipping & returns")} &nbsp;·&nbsp;
        ${item(siteUrl("/about#contact"), "Contact us")}
      </p>
      <p style="${line}">
        ${white(STORE.facebook, "Facebook")} &nbsp;·&nbsp; ${white(STORE.instagram, "Instagram")}
      </p>
      ${note ? html`<p style="${small}">${note}</p>` : ""}
      <p style="${small}">© ${new Date().getFullYear()} ${STORE.name}</p>
    </td>
  </tr>`;
};

/** The shop's own emails need no address or social links: one band that says what this is and opens the admin area */
const staffFooter = (): SafeHtml =>
  html`<tr>
    <td
      bgcolor="${COLOR["navy-deep"]}"
      style="background-color:${COLOR["navy-deep"]};padding:18px 24px;font-family:${FONT.body};font-size:13px;line-height:1.6;color:${COLOR.onDeep};"
    >
      ${STORE.name} · internal email<br />${link(siteUrl("/admin/dashboard"), "Open the admin dashboard", COLOR.onDeep)}
    </td>
  </tr>`;

/**
 * A whole email: the logo on white, the message on a white card over cream, and the footer.
 */
/**
 * A navy band behind the logo. Mail apps in dark mode repaint background colours but not pictures, so the white plate
 * the logo needs (spec 043 D1) is part of the picture, and the band's colour is also given as a picture (a gradient),
 * which most of them leave alone.
 */
const logoHeader = (): SafeHtml =>
  html`<tr>
    <td
      align="center"
      bgcolor="${COLOR.navy}"
      style="background-color:${COLOR.navy};background-image:linear-gradient(${COLOR.navy},${COLOR.navy});padding:18px 16px;"
    >
      <a href="${safeUrl(siteUrl())}">
        <img
          src="${logoUrl()}"
          width="232"
          alt="${STORE.name}"
          style="display:block;width:232px;max-width:100%;height:auto;border:0;font-family:${FONT.heading};font-size:18px;color:${COLOR.white};"
        />
      </a>
    </td>
  </tr>`;

export function layout(options: {
  title: string;
  /** The line a mail app shows next to the subject */
  preheader: string;
  body: HtmlValue;
  /** Small print in the footer, such as how to stop reminder emails */
  footerNote?: HtmlValue;
  /** Emails to the shop's own people get a short footer */
  audience?: "staff";
}): string {
  const page = html`<html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="color-scheme" content="light" />
      <meta name="supported-color-schemes" content="light" />
      <title>${options.title}</title>
      <link href="${FONT_STYLESHEET}" rel="stylesheet" />
    </head>
    <body style="margin:0;padding:0;background-color:${COLOR.cream};">
      <!--text-skip-->
      <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${options.preheader}</div>
      <!--/text-skip-->
      <table
        ${TABLE}
        width="100%"
        bgcolor="${COLOR.cream}"
        style="background-color:${COLOR.cream};"
      >
        <tr>
          <td align="center">
            <!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]-->
            <table ${TABLE} width="100%" style="max-width:600px;text-align:left;">
              ${logoHeader()}
              <tr>
                <td style="padding:20px 12px;">
                  <table
                    ${TABLE}
                    width="100%"
                    bgcolor="${COLOR.white}"
                    style="background-color:${COLOR.white};border:1px solid ${COLOR.border};border-radius:16px;"
                  >
                    <tr>
                      <td style="padding:24px 20px;">${options.body}</td>
                    </tr>
                  </table>
                </td>
              </tr>
              ${options.audience === "staff" ? staffFooter() : footer(options.footerNote)}
            </table>
            <!--[if mso]></td></tr></table><![endif]-->
          </td>
        </tr>
      </table>
    </body>
  </html>`;
  return `<!doctype html>\n${page.toString()}`;
}
