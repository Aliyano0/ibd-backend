import { button, heading, keyValueRows, layout, link, paragraph } from "../components.js";
import { html, multiline, type SafeHtml } from "../html.js";
import type { RenderedEmail } from "./shared.js";

export interface InquiryNotificationData {
  id: string;
  type: "BULK_ORDER" | "SCHOOL_LIST";
  name: string;
  phone: string;
  email?: string | null;
  message: string;
  quantity?: string | null;
  deliveryArea?: string | null;
  source?: string | null;
}

/** A request from the bulk-order form (spec 045). The phone is stored as international digits */
export const inquiryNotice = (inquiry: InquiryNotificationData): RenderedEmail => {
  const label = inquiry.type === "BULK_ORDER" ? "Bulk order" : "School list";
  // A name with a line break could otherwise inject extra mail headers into the subject
  const subjectName = inquiry.name.replace(/[\r\n]+/g, " ").slice(0, 60);
  const subject = `New ${label.toLowerCase()} request from ${subjectName}`;
  const whatsapp = `https://wa.me/${encodeURIComponent(inquiry.phone)}`;
  const optional = (title: string, value: string | null | undefined): Array<[string, string]> =>
    value ? [[title, value]] : [];
  const rows: Array<[string, string | SafeHtml]> = [
    ["Type", label],
    ["Name", inquiry.name],
    ["Phone", link(whatsapp, `+${inquiry.phone}`)],
    ...(inquiry.email
      ? [["Email", link(`mailto:${inquiry.email}`, inquiry.email)] as [string, SafeHtml]]
      : []),
    ...optional("Quantity", inquiry.quantity),
    ...optional("Delivery area", inquiry.deliveryArea),
    ["Message", multiline(inquiry.message)],
    ...optional("Source", inquiry.source),
    ["Reference", inquiry.id],
  ];
  return {
    subject,
    html: layout({
      audience: "staff",
      title: subject,
      preheader: `${label} request from the website form.`,
      body: html`${heading(`New ${label.toLowerCase()} request`)}
      ${paragraph("Sent from the form on the website.")} ${keyValueRows(rows)}
      ${button({ href: whatsapp, label: "Reply on WhatsApp" })}`,
    }),
  };
};
