/**
 * Spec 056 §4–§5 — feature switch, scheduling and the daily send against local `ibd_test`.
 * Mailer is unconfigured, so no real email leaves the machine; EmailLog rows are the witness.
 */
import { beforeAll, afterAll, beforeEach, jest, expect, it } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { updateOrderStatus } from "@services/order.service.js";
import { clearStoreSettingsCache } from "@services/store-settings.service.js";
import { sendDueReviewInvites } from "@services/review-invite.service.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("review-invites.db");

describeDb("Review invites (spec 056 §4–§5)", () => {
  const runId = `ri${Date.now().toString(36)}`;
  const address = {
    fullName: "Invite Test Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "7 Invite Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };
  let productId = "";
  const orderIds: string[] = [];
  const emails = [`${runId}-a@example.test`, `${runId}-b@example.test`, `${runId}-c@example.test`];

  const settingKeys = ["feature.review_invites", "review_invites.wait_days"];

  const makeOrder = async (
    email: string | null,
    status: "CONFIRMED" | "DELIVERED" = "CONFIRMED",
  ) => {
    const order = await prisma.order.create({
      data: {
        orderNumber: `${runId}-${orderIds.length}-${email ?? "guest"}-long`,
        displayNumber: `IBD-${runId.toUpperCase().slice(0, 4)}${orderIds.length}`,
        status,
        paymentMethod: "COD",
        paymentStatus: "PENDING",
        subtotal: 500,
        total: 500,
        guestEmail: email,
        shippingAddress: JSON.stringify(address),
        billingAddress: JSON.stringify(address),
        items: {
          create: [
            {
              productId,
              productName: `Invite ${runId}`,
              sku: `${runId}-sku`,
              quantity: 1,
              unitPrice: 500,
              totalPrice: 500,
            },
          ],
        },
      },
    });
    orderIds.push(order.id);
    return order.id;
  };

  const setSwitch = async (enabled: boolean, waitDays = 3) => {
    await prisma.storeSetting.upsert({
      where: { key: settingKeys[0]! },
      create: { key: settingKeys[0]!, value: String(enabled) },
      update: { value: String(enabled) },
    });
    await prisma.storeSetting.upsert({
      where: { key: settingKeys[1]! },
      create: { key: settingKeys[1]!, value: String(waitDays) },
      update: { value: String(waitDays) },
    });
    clearStoreSettingsCache();
  };

  beforeAll(async () => {
    await DatabaseClient.connect();
    productId = (
      await prisma.product.create({
        data: {
          name: `Invite ${runId}`,
          slug: `${runId}-product`,
          sku: `${runId}-sku`,
          price: 500,
          stockQuantity: 10,
        },
      })
    ).id;
  });

  beforeEach(async () => {
    await prisma.reviewInvite.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.emailLog.deleteMany({ where: { email: { in: emails } } });
  });

  afterAll(async () => {
    try {
      await prisma.reviewInvite.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.emailLog.deleteMany({ where: { email: { in: emails } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.storeSetting.deleteMany({ where: { key: { in: settingKeys } } });
      clearStoreSettingsCache();
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("schedules only on the first delivery, only while switched on, and only with an email", async () => {
    await setSwitch(false);
    const offOrder = await makeOrder(emails[0]!);
    await updateOrderStatus(offOrder, { status: "DELIVERED" });
    expect(await prisma.reviewInvite.count({ where: { orderId: offOrder } })).toBe(0);

    await setSwitch(true, 3);
    const onOrder = await makeOrder(emails[1]!);
    await updateOrderStatus(onOrder, { status: "DELIVERED" });
    const invite = await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId: onOrder } });
    const deliveredAt = (await prisma.order.findUniqueOrThrow({ where: { id: onOrder } }))
      .deliveredAt!;
    expect(invite.scheduledFor.getTime()).toBe(deliveredAt.getTime() + 3 * 24 * 60 * 60 * 1000);
    expect(invite.email).toBe(emails[1]);
    expect(invite.sentAt).toBeNull();
    expect(invite.tokenHash).toBeNull();

    await updateOrderStatus(onOrder, { status: "DELIVERED" });
    expect(await prisma.reviewInvite.count({ where: { orderId: onOrder } })).toBe(1);

    const noEmail = await makeOrder(null);
    await updateOrderStatus(noEmail, { status: "DELIVERED" });
    expect(await prisma.reviewInvite.count({ where: { orderId: noEmail } })).toBe(0);
  });

  it("sends a due invite once, stores only the hash, and sets a seven-day expiry", async () => {
    await setSwitch(true);
    const orderId = await makeOrder(emails[1]!, "DELIVERED");
    await prisma.reviewInvite.create({
      data: {
        orderId,
        email: emails[1]!,
        scheduledFor: new Date(Date.now() - 60 * 60 * 1000),
      },
    });

    await sendDueReviewInvites();
    const sent = await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId } });
    expect(sent.sentAt).toBeInstanceOf(Date);
    expect(sent.attempts).toBe(1);
    expect(sent.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(sent.expiresAt!.getTime() - sent.sentAt!.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
    expect(
      await prisma.emailLog.count({ where: { email: emails[1], emailType: "REVIEW_INVITE" } }),
    ).toBe(1);

    const firstSentAt = sent.sentAt!.getTime();
    await sendDueReviewInvites();
    const again = await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId } });
    expect(again.sentAt!.getTime()).toBe(firstSentAt);
    expect(again.attempts).toBe(1);
  });

  it("does nothing while off and cancels invites for no-longer-delivered or refunded orders", async () => {
    const offOrder = await makeOrder(emails[0]!, "DELIVERED");
    await prisma.reviewInvite.create({
      data: {
        orderId: offOrder,
        email: emails[0]!,
        scheduledFor: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    await setSwitch(false);
    await sendDueReviewInvites();
    expect(
      (await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId: offOrder } })).sentAt,
    ).toBeNull();

    const refunded = await makeOrder(emails[2]!, "DELIVERED");
    const refundedInvite = await prisma.reviewInvite.create({
      data: {
        orderId: refunded,
        email: emails[2]!,
        scheduledFor: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    await prisma.order.update({ where: { id: refunded }, data: { paymentStatus: "REFUNDED" } });
    await setSwitch(true);
    await sendDueReviewInvites();
    const cancelled = await prisma.reviewInvite.findUniqueOrThrow({
      where: { id: refundedInvite.id },
    });
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(cancelled.sentAt).toBeNull();
  });

  it("respects the env daily cap and never emails over it", async () => {
    await setSwitch(true);
    const orderId = await makeOrder(emails[2]!, "DELIVERED");
    await prisma.reviewInvite.create({
      data: {
        orderId,
        email: emails[2]!,
        scheduledFor: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    const previous = process.env.REVIEW_INVITE_DAILY_CAP;
    process.env.REVIEW_INVITE_DAILY_CAP = "0";
    try {
      await sendDueReviewInvites();
    } finally {
      if (previous === undefined) delete process.env.REVIEW_INVITE_DAILY_CAP;
      else process.env.REVIEW_INVITE_DAILY_CAP = previous;
    }
    expect((await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId } })).sentAt).toBeNull();
  });
});
