/**
 * Spec 054 §4.4/§4.5/§4.6 (phase 3): bank-transfer manual orders, verification without a receipt,
 * and the customer-facing order projections. Real local DB; the mailer is on its credential-less
 * path, so every attempted send leaves an `EmailLog` row — that is how the email assertions work.
 */
import { jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { createManualOrderWithIdempotency } from "@services/manual-order.service.js";
import { getVerificationHistory, verifyPayment } from "@services/payment.service.js";
import { getAllOrders, getOrderById, getUserOrders } from "@services/order.service.js";
import type { CreateManualOrderData } from "@validators/order.validator.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("manual-order-payment.db");

describeDb("Manual bank-transfer order + reads (spec 054 phase 3)", () => {
  const runId = `mop${Date.now().toString(36)}`;
  const phone = "+923009998877";
  let productId = "";
  let shippingMethodId = "";
  let adminId = "";
  let customerId = "";

  const baseInput = (over: Partial<CreateManualOrderData> = {}): CreateManualOrderData => ({
    channel: "PHONE",
    fullName: "Manual Transfer Buyer",
    phoneNumber: phone,
    addressLine1: "3 Transfer Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "",
    items: [{ productId, quantity: 1 }],
    shippingMethodId,
    paymentMethod: "BANK_TRANSFER",
    paymentReceived: false,
    expectedTotal: 150,
    ...over,
  });

  const create = (over: Partial<CreateManualOrderData> = {}) =>
    createManualOrderWithIdempotency(baseInput(over), adminId, crypto.randomUUID());

  const emailsTo = (email: string) =>
    prisma.emailLog.findMany({
      where: { email },
      select: { emailType: true, subject: true },
      orderBy: { sentAt: "asc" },
    });

  // Shop notices of earlier runs stay in the log, and order numbers are random: count only this run's
  const startedAt = new Date(Date.now() - 60_000);
  const adminNoticesFor = (displayNumber: string) =>
    prisma.emailLog.findMany({
      where: {
        subject: { contains: `NEW MANUAL ORDER ${displayNumber}` },
        sentAt: { gte: startedAt },
      },
      select: { email: true, subject: true },
    });

  beforeAll(async () => {
    await DatabaseClient.connect();

    const product = await prisma.product.create({
      data: {
        name: `MOP ${runId}`,
        slug: `${runId}-p`,
        sku: `${runId}-p`,
        price: 100,
        stockQuantity: 200,
      },
    });
    productId = product.id;

    const shipping = await prisma.shippingMethod.create({
      data: { name: `MOP Ship ${runId}`, code: `${runId}-ship`, duration: "1 day", baseCost: 50 },
    });
    shippingMethodId = shipping.id;

    const admin = await prisma.user.create({
      data: {
        email: `${runId}-admin@example.test`,
        password: "x",
        fullName: "Admin",
        role: "ADMIN",
      },
    });
    adminId = admin.id;

    const customer = await prisma.user.create({
      data: {
        email: `${runId}-customer@example.test`,
        password: "x",
        fullName: "Customer",
        role: "USER",
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    try {
      await prisma.idempotencyKey.deleteMany({ where: { scope: `staff:${adminId}` } });
      await prisma.order.deleteMany({ where: { guestPhone: phone } });
      await prisma.emailLog.deleteMany({ where: { email: { startsWith: runId } } });
      await prisma.product.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.shippingMethod.deleteMany({ where: { code: { startsWith: runId } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: runId } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("bank transfer received: CONFIRMED + PAID, a PAID Payment row with audit fields and no receipt", async () => {
    const email = `${runId}-received@example.test`;
    const { order } = await create({
      email,
      paymentReceived: true,
      paymentAccountSelected: "bank",
    });

    expect(order.status).toBe("CONFIRMED");
    expect(order.paymentStatus).toBe("PAID");
    expect(order.paymentMethod).toBe("BANK_TRANSFER");
    expect(order.source).toBe("MANUAL");

    const payment = await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paymentMethod).toBe("BANK_TRANSFER");
    expect(Number(payment.amount)).toBe(150);
    expect(payment.accountUsed).toBe("bank");
    expect(payment.receiptPublicId).toBeNull();
    expect(payment.paidAt).not.toBeNull();
    expect(payment.verifiedAt).not.toBeNull();
    expect(payment.verifiedBy).toBe(adminId);

    // Customer gets the payment-approved confirmation — never the receipt-based pending email.
    const customerEmails = await emailsTo(email);
    expect(customerEmails.map((row) => row.emailType)).toEqual(["PAYMENT_APPROVED"]);

    // The shop always gets the dedicated manual notice, saying "manual".
    const notices = await adminNoticesFor(order.displayNumber!);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.subject).toContain("MANUAL");
  });

  it("bank transfer not yet: PENDING with a receiptless PENDING Payment row and the pending-verification email", async () => {
    const email = `${runId}-pending@example.test`;
    const { order } = await create({ email, paymentReceived: false });

    expect(order.status).toBe("PENDING");
    expect(order.paymentStatus).toBe("PENDING");

    const payment = await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(payment.paymentStatus).toBe("PENDING");
    expect(payment.receiptPublicId).toBeNull();
    expect(payment.verifiedAt).toBeNull();
    expect(payment.paidAt).toBeNull();

    const customerEmails = await emailsTo(email);
    expect(customerEmails.map((row) => row.emailType)).toEqual(["PAYMENT_PENDING_VERIFICATION"]);
    expect(await adminNoticesFor(order.displayNumber!)).toHaveLength(1);
  });

  it("no email: nothing goes to a customer, but the shop notice is still sent", async () => {
    const { order } = await create({ paymentReceived: false });

    expect(await emailsTo(`${runId}-nobody@example.test`)).toEqual([]);
    expect(await adminNoticesFor(order.displayNumber!)).toHaveLength(1);
  });

  it("verifyPayment approves a no-receipt manual transfer and it appears in verification history", async () => {
    const email = `${runId}-approve@example.test`;
    const { order } = await create({ email, paymentReceived: false });

    const result = await verifyPayment(order.id, { approved: true }, adminId);
    expect(result.status).toBe("CONFIRMED");

    const updated = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe("CONFIRMED");
    expect(updated.paymentStatus).toBe("PAID");

    const payment = await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.verifiedBy).toBe(adminId);
    expect(payment.verifiedAt).not.toBeNull();
    expect(payment.paidAt).not.toBeNull();

    const history = await getVerificationHistory({ page: 1, limit: 100, status: "all" });
    const row = history.history.find((item) => item.orderId === order.id);
    expect(row).toBeDefined();
    expect(row!.status).toBe("approved");
    expect(row!.receiptUrl).toBeNull();
    expect(row!.verifiedBy).toBe(adminId);

    const customerEmails = await emailsTo(email);
    expect(customerEmails.map((item) => item.emailType)).toContain("PAYMENT_APPROVED");
  });

  it("verifyPayment rejects a no-receipt manual transfer without asking for a receipt upload", async () => {
    const email = `${runId}-reject@example.test`;
    const { order } = await create({ email, paymentReceived: false });

    await verifyPayment(
      order.id,
      { approved: false, rejectionReason: "Transfer not found in the account" },
      adminId,
    );

    const updated = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe("PAYMENT_REJECTED");
    expect(updated.paymentStatus).toBe("FAILED");

    const payment = await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(payment.paymentStatus).toBe("FAILED");
    expect(payment.rejectedReason).toBe("Transfer not found in the account");

    const customerEmails = await emailsTo(email);
    expect(customerEmails.map((item) => item.emailType)).toContain("PAYMENT_REJECTED");
  });

  it("customers never see staff-only manual-order fields; staff reads keep them", async () => {
    const { order } = await create({
      paymentReceived: false,
      // Admin overrides: line price 80 (catalogue 100), fee 70 (method 50), discount 10 with a reason.
      items: [{ productId, quantity: 1, unitPrice: 80 }],
      shippingCost: 70,
      discountAmount: 10,
      discountReason: "Loyal customer",
      expectedTotal: 140,
    });

    // Simulate the order later being attached to an account (the projection must still hide the fields).
    await prisma.order.update({ where: { id: order.id }, data: { userId: customerId } });

    const customerOrders = await getUserOrders(customerId, { page: 1, limit: 10 });
    const listed = customerOrders.orders.find((item) => item.id === order.id)!;
    expect(listed).toBeDefined();
    expect(listed).not.toHaveProperty("source");
    expect(listed).not.toHaveProperty("channel");
    expect(listed).not.toHaveProperty("createdByStaffId");
    expect(listed).not.toHaveProperty("createdByStaff");
    expect(listed).not.toHaveProperty("listShippingCost");
    expect(listed).not.toHaveProperty("discountReason");
    expect(listed.items[0]).not.toHaveProperty("listUnitPrice");

    const asCustomer = await getOrderById(order.id, customerId, false);
    expect(asCustomer).not.toHaveProperty("source");
    expect(asCustomer).not.toHaveProperty("channel");
    expect(asCustomer).not.toHaveProperty("createdByStaffId");
    expect(asCustomer).not.toHaveProperty("createdByStaff");
    expect(asCustomer).not.toHaveProperty("listShippingCost");
    expect(asCustomer).not.toHaveProperty("discountReason");
    expect(asCustomer.items[0]).not.toHaveProperty("listUnitPrice");

    const asStaff = await getOrderById(order.id, adminId, true);
    expect(asStaff.source).toBe("MANUAL");
    expect(asStaff.channel).toBe("PHONE");
    expect(asStaff.createdByStaffId).toBe(adminId);
    expect(asStaff.createdByStaff?.fullName).toBe("Admin");
    expect(Number(asStaff.listShippingCost)).toBe(50);
    expect(Number(asStaff.shippingCost)).toBe(70);
    expect(asStaff.discountReason).toBe("Loyal customer");
    expect(Number(asStaff.items[0]!.listUnitPrice)).toBe(100);

    const adminList = await getAllOrders({ page: 1, limit: 10, userId: customerId });
    const adminRow = adminList.orders.find((item) => item.id === order.id)!;
    expect(adminRow.source).toBe("MANUAL");
    expect(adminRow.channel).toBe("PHONE");
    expect(adminRow.createdByStaffId).toBe(adminId);
    expect(adminRow.createdByStaff?.fullName).toBe("Admin");
  });
});
