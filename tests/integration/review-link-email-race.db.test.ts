/**
 * Spec 072 §4.3 — staff make a link while the job is sending the email for the same order, and that email fails.
 * On its own because the mailer is replaced.
 */
import { afterAll, beforeAll, expect, it, jest } from "@jest/globals";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

const send = jest.fn<(args: { firstName: string }) => Promise<void>>();
jest.unstable_mockModule("@services/email.service.js", () => ({ sendReviewInviteEmail: send }));

const { default: DatabaseClient, prisma } = await import("@config/database.js");
const { clearStoreSettingsCache } = await import("@services/store-settings.service.js");
const { lookupReviewInvite, sendDueReviewInvites } =
  await import("@services/review-invite.service.js");
const { createOrderReviewLink } = await import("@services/review-link.service.js");

jest.setTimeout(120_000);
announceSkippedDbSuite("review-link-email-race.db");

describeDb("A staff link and a failing review email (spec 072 §4.3)", () => {
  const runId = `rr${Date.now().toString(36)}`;
  const key = "feature.review_invites";
  let productId = "";
  let staffId = "";
  const orderIds: string[] = [];

  const waitingOrder = async (): Promise<string> => {
    const address = JSON.stringify({ fullName: "Nida Raza" });
    const n = orderIds.length;
    const { id } = await prisma.order.create({
      data: {
        orderNumber: `${runId}-${n}`,
        displayNumber: `IBD-${runId.toUpperCase().slice(-5)}${n}`,
        guestEmail: `${runId}@example.test`,
        status: "DELIVERED",
        paymentMethod: "COD",
        paymentStatus: "PAID",
        subtotal: 10,
        total: 10,
        shippingAddress: address,
        billingAddress: address,
        items: {
          create: [
            { productId, productName: "P", sku: "s", quantity: 1, unitPrice: 10, totalPrice: 10 },
          ],
        },
        reviewInvite: {
          create: { email: `${runId}@example.test`, scheduledFor: new Date(Date.now() - 1000) },
        },
      },
    });
    orderIds.push(id);
    return id;
  };

  beforeAll(async () => {
    await DatabaseClient.connect();
    await prisma.storeSetting.upsert({
      where: { key },
      create: { key, value: "true" },
      update: { value: "true" },
    });
    clearStoreSettingsCache();
    productId = (
      await prisma.product.create({
        data: { name: runId, slug: runId, sku: runId, price: 10, stockQuantity: 1 },
      })
    ).id;
    staffId = (
      await prisma.user.create({
        data: { email: `${runId}-s@example.test`, fullName: "Staff", role: "ADMIN" },
      })
    ).id;
  });

  afterAll(async () => {
    try {
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.user.deleteMany({ where: { id: staffId } });
      await prisma.storeSetting.deleteMany({ where: { key } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("keeps the link staff handed out, and greets by the name in the address", async () => {
    const orderId = await waitingOrder();
    let url = "";
    send.mockImplementation(async (args) => {
      expect(args.firstName).toBe("Nida");
      ({ url } = await createOrderReviewLink(orderId, staffId));
      throw new Error("mail provider down");
    });
    await sendDueReviewInvites();
    expect(send).toHaveBeenCalledTimes(1);
    const page = await lookupReviewInvite({ token: url.split("/review/")[1]! });
    expect(page.products).toHaveLength(1);
  });

  it("still frees the row for another day when no staff link was made", async () => {
    const orderId = await waitingOrder();
    send.mockRejectedValue(new Error("mail provider down"));
    await sendDueReviewInvites();
    const row = await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId } });
    expect(row).toMatchObject({ sentAt: null, tokenHash: null, expiresAt: null, attempts: 1 });
  });
});
