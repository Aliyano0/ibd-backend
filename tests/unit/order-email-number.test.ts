/**
 * Emails show the short order number and still link to the tracking page (spec 046).
 * The mailer is on its credential-less path in tests (see email-test-guard), so the subject and the
 * start of the body are captured from the log line the service writes instead of being sent.
 */
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.unstable_mockModule("@utils/logger.js", () => ({ default: log }));
jest.unstable_mockModule("@config/database.js", () => ({
  prisma: { emailLog: { create: jest.fn(async () => ({})) } },
}));

const { sendOrderDeliveredEmail, sendXPayPaymentFailedEmail } =
  await import("@services/email.service.js");
const { orderItemsTable } = await import("@services/email/components.js");

/** One order line as every email that lists items prints it */
const itemLine = (giftWrap: { fee: number; message: string | null } | null | undefined): string =>
  String(
    orderItemsTable([{ name: "Diary", quantity: 1, unitPrice: 500, totalPrice: 500, giftWrap }]),
  );

const captured = () =>
  log.info.mock.calls
    .map((c) => c[1] as { subject?: string } | undefined)
    .filter((x): x is { subject: string } => !!x?.subject);

describe("order emails use the short number", () => {
  beforeEach(() => log.info.mockClear());

  it("delivered email: subject shows IBD-QK418, never the long reference", async () => {
    await sendOrderDeliveredEmail(
      {
        id: "o1",
        orderNumber: "cmuoxklji0002p6zpqjka76ee",
        displayNumber: "IBD-QK418",
        total: 100 as never,
        userId: null,
      },
      { customerEmail: "sara@example.com", customerName: "Sara" },
    );
    const [mail] = captured();
    expect(mail!.subject).toBe("Order Delivered — IBD-QK418");
    expect(mail!.subject).not.toContain("cmuoxklji");
  });

  it("payment-failed email: subject shows the short number", async () => {
    await sendXPayPaymentFailedEmail(
      { orderNumber: "cmuoxklji0002p6zpqjka76ee", displayNumber: "IBD-QK418", userId: null },
      { customerEmail: "sara@example.com", customerName: "Sara" },
    );
    expect(captured()[0]!.subject).toContain("IBD-QK418");
  });

  it("falls back to the old reference for orders placed before short numbers", async () => {
    await sendOrderDeliveredEmail(
      {
        id: "o2",
        orderNumber: "cmuoxklji0002p6zpqjka76ee",
        displayNumber: null,
        total: 100 as never,
        userId: null,
      },
      { customerEmail: "sara@example.com", customerName: "Sara" },
    );
    expect(captured()[0]!.subject).toBe("Order Delivered — cmuoxklji0002p6zpqjka76ee");
  });
});

describe("gift wrap in order emails (spec 047)", () => {
  it("shows the fee and the printed message under the item", () => {
    const html = itemLine({ fee: 200, message: "Happy birthday Sara!" }).replace(/\s+/g, " ");
    expect(html).toContain("Gift wrap +Rs. 200");
    expect(html).toContain("Happy birthday Sara!");
  });

  it("escapes the customer-typed message so it can never inject markup into the owner's inbox", () => {
    const html = itemLine({ fee: 200, message: "<script>alert(1)</script> \"x\" & 'y'" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&amp;");
  });

  it("prints nothing for an unwrapped line", () => {
    expect(itemLine(null)).not.toContain("Gift wrap");
    expect(itemLine(undefined)).not.toContain("Gift wrap");
  });
});
