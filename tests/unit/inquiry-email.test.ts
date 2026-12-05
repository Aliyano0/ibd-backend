/**
 * Owner notification email (spec 045). Everything in the message is customer-typed, so it must be
 * HTML-escaped, and the subject must not be able to carry a line break (mail-header injection).
 * The Brevo client and the database are stubbed; the real email service runs.
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";

process.env.ADMIN_EMAIL = "owner@example.com";

const sendMail = jest.fn(
  async (_email: { to: string; subject: string; html: string; replyTo?: string }) => ({
    sent: true as const,
    messageId: "m1",
  }),
);
const emailLogCreate = jest.fn(async (_args: unknown) => ({}));

jest.unstable_mockModule("@services/email/brevo-client.js", () => ({
  sendBrevoEmail: (email: Parameters<typeof sendMail>[0]) => sendMail(email),
}));
jest.unstable_mockModule("@config/database.js", () => ({
  prisma: { emailLog: { create: (a: unknown) => emailLogCreate(a) } },
}));

const { sendAdminInquiryNotification, sendWelcomeEmail } =
  await import("@services/email.service.js");

const inquiry = {
  id: "inq_1",
  type: "BULK_ORDER" as const,
  name: "Ahmed Khan",
  phone: "923332359864",
  email: "ahmed@example.com",
  message: "50 reams of A4 paper",
  quantity: "50 reams",
  deliveryArea: "Landhi",
  source: "hero-bulk",
};

describe("sendAdminInquiryNotification", () => {
  beforeEach(() => {
    sendMail.mockClear();
    emailLogCreate.mockClear();
  });

  it("goes to the owner, labelled by type, with a WhatsApp link for the customer", async () => {
    await sendAdminInquiryNotification(inquiry);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe("owner@example.com");
    expect(mail.subject).toBe("New bulk order request from Ahmed Khan");
    expect(mail.html).toContain("https://wa.me/923332359864");
    expect(mail.html).toContain("50 reams");
    expect(emailLogCreate).toHaveBeenCalledTimes(1); // logged like every other transactional email
  });

  // Spec 062 §7, question 5
  it("gives customer emails the shop's reply address, and its own emails none", async () => {
    await sendAdminInquiryNotification(inquiry);
    await sendWelcomeEmail("shopper@example.test", "Shopper");
    expect(sendMail.mock.calls[0][0].replyTo).toBeUndefined();
    expect(sendMail.mock.calls[1][0].replyTo).toBe("info@iqbalbookdepot.com");
  });

  it("labels a school list correctly", async () => {
    await sendAdminInquiryNotification({ ...inquiry, type: "SCHOOL_LIST" });
    expect(sendMail.mock.calls[0][0].subject).toContain("school list request");
  });

  it("escapes HTML in every customer-typed field", async () => {
    await sendAdminInquiryNotification({
      ...inquiry,
      name: "<script>alert(1)</script>",
      message: "<img src=x onerror=alert(1)>\nsecond line",
      quantity: '"><b>x</b>',
      deliveryArea: "O'Hara & Sons",
      email: 'a"onmouseover="x@example.com',
    });
    const { html } = sendMail.mock.calls[0][0];

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("O&#39;Hara &amp; Sons");
    expect(html).toContain("second line"); // newlines are kept as <br>, not dropped
    expect(html).toContain("<br />");
  });

  it("cannot be used to inject a mail header through the name", async () => {
    await sendAdminInquiryNotification({ ...inquiry, name: "Ahmed\r\nBcc: attacker@example.com" });
    const { subject } = sendMail.mock.calls[0][0];

    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe("New bulk order request from Ahmed Bcc: attacker@example.com");
  });
});
