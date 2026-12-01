/**
 * Spec 055 §5 — real database coverage for the shipment write path and the customer-facing
 * `shipment` view. Local `ibd_test` only (see `describeDb`); no mailer, XPay or Cloudinary.
 */
import { beforeAll, afterAll, jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { createOrder, updateOrderStatus, trackGuestOrder } from "@services/order.service.js";
import { listCourierNames, saveShipment } from "@services/courier/courier.service.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("courier-tracking.db");

describeDb("Courier tracking writes and reads (spec 055)", () => {
  const runId = `cr${Date.now().toString(36)}`;
  const email = `${runId}@example.test`;
  const address = {
    fullName: "Courier Test Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "1 Tracking Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };
  let orderId = "";
  let displayNumber = "";
  let staffId = "";

  beforeAll(async () => {
    await DatabaseClient.connect();
    staffId = (
      await prisma.user.create({
        data: {
          email: `${runId}-staff@example.test`,
          fullName: "Courier Test Staff",
          role: "ADMIN",
        },
      })
    ).id;
    const product = await prisma.product.create({
      data: {
        name: `Courier ${runId}`,
        slug: `${runId}-product`,
        sku: `${runId}-sku`,
        price: 500,
        stockQuantity: 10,
      },
    });
    await createOrder({
      shippingAddress: address,
      paymentMethod: "COD",
      sameAsShipping: true,
      createAccount: false,
      guestEmail: email,
      guestPhone: address.phoneNumber,
      guestFullName: address.fullName,
      items: [{ productId: product.id, quantity: 1 }],
    } as never);
    const order = await prisma.order.findFirstOrThrow({
      where: { guestEmail: email },
      orderBy: { createdAt: "desc" },
    });
    orderId = order.id;
    displayNumber = order.displayNumber;
  });

  afterAll(async () => {
    try {
      await prisma.shipment.deleteMany({ where: { orderId } });
      await prisma.emailLog.deleteMany({ where: { email } });
      await prisma.orderItem.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
      await prisma.product.deleteMany({ where: { slug: `${runId}-product` } });
      await prisma.user.deleteMany({ where: { id: staffId } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("saves the SHIPPED-step shipment in the same transaction and syncs the legacy number", async () => {
    await updateOrderStatus(
      orderId,
      {
        status: "SHIPPED",
        shipment: {
          courierName: "Speedy Courier",
          trackingNumber: "PK-123/4",
          trackingUrl: "https://example.com/t/1",
        },
      },
      staffId,
    );

    const rows = await prisma.shipment.findMany({ where: { orderId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      courierCode: "manual",
      courierName: "Speedy Courier",
      trackingNumber: "PK-123/4",
      trackingUrl: "https://example.com/t/1",
      source: "MANUAL",
      createdByStaffId: staffId,
    });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).trackingNumber).toBe(
      "PK-123/4",
    );
  });

  it("exposes only the safe shipment fields on guest track-order", async () => {
    const answer = await trackGuestOrder(email, displayNumber);
    expect(answer.shipment).toEqual({
      courierName: "Speedy Courier",
      trackingNumber: "PK-123/4",
      trackingUrl: "https://example.com/t/1",
    });
    expect(answer).not.toHaveProperty("shipments");
    expect(answer).not.toHaveProperty("shippedEmailSentAt");
  });

  it("adds a re-send row and makes it current; distinct names are listed", async () => {
    await prisma.$transaction((tx) =>
      saveShipment(tx, {
        orderId,
        courierName: "Speedy Courier",
        trackingNumber: "PK-999",
        newShipment: true,
        createdByStaffId: staffId,
      }),
    );

    expect(await prisma.shipment.count({ where: { orderId } })).toBe(2);
    const answer = await trackGuestOrder(email, displayNumber);
    expect(answer.shipment?.trackingNumber).toBe("PK-999");
    expect(answer.trackingNumber).toBe("PK-999");
    expect(await listCourierNames()).toContain("Speedy Courier");
    const names = await listCourierNames();
    expect(names.filter((name) => name === "Speedy Courier")).toHaveLength(1);
  });
});
