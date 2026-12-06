/**
 * Spec 054 §4.3/§4.4/§4.5 (phase 2): staff manual COD order on the shared order steps.
 * Real local DB. No emails (transport disabled in tests); asserts DB effects + errors.
 */
import { jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { createManualOrderWithIdempotency } from "@services/manual-order.service.js";
import type { CreateManualOrderData } from "@validators/order.validator.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("manual-order.db");

describeDb("Manual COD order (spec 054 phase 2)", () => {
  const runId = `mo${Date.now().toString(36)}`;
  let productId = "";
  let shippingMethodId = "";
  let adminId = "";
  let moderatorId = "";

  const baseInput = (over: Partial<CreateManualOrderData> = {}): CreateManualOrderData => ({
    channel: "WHATSAPP",
    fullName: "Manual Buyer",
    phoneNumber: "+923001234567",
    addressLine1: "1 Test Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "",
    items: [{ productId, quantity: 1 }],
    shippingMethodId,
    paymentMethod: "COD",
    expectedTotal: 0,
    ...over,
  });

  beforeAll(async () => {
    await DatabaseClient.connect();

    const product = await prisma.product.create({
      data: {
        name: `MO ${runId}`,
        slug: `${runId}-p`,
        sku: `${runId}-p`,
        price: 100,
        stockQuantity: 50,
      },
    });
    productId = product.id;

    const shipping = await prisma.shippingMethod.create({
      data: { name: `MO Ship ${runId}`, code: `${runId}-ship`, duration: "1 day", baseCost: 50 },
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

    const mod = await prisma.user.create({
      data: {
        email: `${runId}-mod@example.test`,
        password: "x",
        fullName: "Mod",
        role: "MODERATOR",
      },
    });
    moderatorId = mod.id;
  });

  afterAll(async () => {
    try {
      await prisma.idempotencyKey.deleteMany({ where: { scope: { contains: runId } } });
      // Only this file's staff: other suites run at the same time and hold `staff:` claims of their own.
      await prisma.idempotencyKey.deleteMany({
        where: { scope: { in: [`staff:${adminId}`, `staff:${moderatorId}`] } },
      });
      await prisma.order.deleteMany({ where: { guestPhone: "+923001234567" } });
      await prisma.product.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.shippingMethod.deleteMany({ where: { code: { startsWith: runId } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: runId } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  const key = () => crypto.randomUUID();

  test("creates a CONFIRMED COD manual order: source/channel/staff, no Payment row, stock taken once", async () => {
    const before = (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .stockQuantity;

    const total = 150; // goods 100 + shipping 50
    const { order, replayed } = await createManualOrderWithIdempotency(
      baseInput({ expectedTotal: total }),
      adminId,
      key(),
    );

    expect(replayed).toBe(false);
    expect(order.source).toBe("MANUAL");
    expect(order.channel).toBe("WHATSAPP");
    expect(order.createdByStaffId).toBe(adminId);
    expect(order.createdByStaff?.fullName).toBe("Admin");
    expect(order.status).toBe("CONFIRMED");
    expect(order.paymentStatus).toBe("PENDING");
    expect(order.paymentMethod).toBe("COD");
    expect(order.userId).toBeNull(); // no account creation
    expect(Number(order.total)).toBe(total);

    // no Payment row for COD (decision 6)
    const payment = await prisma.payment.findUnique({ where: { orderId: order.id } });
    expect(payment).toBeNull();

    // stock taken exactly once
    const after = (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .stockQuantity;
    expect(after).toBe(before - 1);
  });

  test("required Idempotency-Key: missing -> 400 IDEMPOTENCY_KEY_REQUIRED", async () => {
    await expect(
      createManualOrderWithIdempotency(baseInput({ expectedTotal: 150 }), adminId, undefined),
    ).rejects.toMatchObject({ statusCode: 400, code: "IDEMPOTENCY_KEY_REQUIRED" });
  });

  test("same key + same body replays without taking stock twice", async () => {
    const k = key();
    const input = baseInput({ expectedTotal: 150 });
    const before = (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .stockQuantity;

    const first = await createManualOrderWithIdempotency(input, adminId, k);
    const second = await createManualOrderWithIdempotency(input, adminId, k);

    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);

    const after = (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .stockQuantity;
    expect(after).toBe(before - 1); // only once
  });

  test("same key + different body -> 422 IDEMPOTENCY_MISMATCH", async () => {
    const k = key();
    await createManualOrderWithIdempotency(baseInput({ expectedTotal: 150 }), adminId, k);
    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 150, notes: "different" }),
        adminId,
        k,
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_MISMATCH" });
  });

  test("totals mismatch -> 409 ConflictError", async () => {
    await expect(
      createManualOrderWithIdempotency(baseInput({ expectedTotal: 999 }), adminId, key()),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  test("shipping method required (rejects when missing)", async () => {
    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 150, shippingMethodId: "" }),
        adminId,
        key(),
      ),
    ).rejects.toThrow();
  });

  test("options required: product with active variants needs variantId", async () => {
    const sized = await prisma.product.create({
      data: {
        name: `MO sized ${runId}`,
        slug: `${runId}-s`,
        sku: `${runId}-s`,
        price: 100,
        stockQuantity: 50,
      },
    });
    await prisma.productVariant.create({
      data: {
        productId: sized.id,
        name: "A5",
        sku: `${runId}-v`,
        price: 100,
        stockQuantity: 50,
        attributes: "{}",
      },
    });

    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 150, items: [{ productId: sized.id, quantity: 1 }] }),
        adminId,
        key(),
      ),
    ).rejects.toThrow();
  });

  test("admin may override the delivery fee; the method cost is snapshotted", async () => {
    const { order } = await createManualOrderWithIdempotency(
      baseInput({ expectedTotal: 180, shippingCost: 80 }), // goods 100 + fee 80
      adminId,
      key(),
    );

    expect(Number(order.shippingCost)).toBe(80);
    // The method charges 50; the original cost is kept for the admin's audit view.
    expect(Number(order.listShippingCost)).toBe(50);
    expect(Number(order.total)).toBe(180);
  });

  test("staff may sell a hidden product and an inactive variant", async () => {
    const hidden = await prisma.product.create({
      data: {
        name: `MO hidden ${runId}`,
        slug: `${runId}-hidden`,
        sku: `${runId}-hidden`,
        price: 100,
        stockQuantity: 5,
        isActive: false,
      },
    });

    const hiddenOrder = await createManualOrderWithIdempotency(
      baseInput({ expectedTotal: 150, items: [{ productId: hidden.id, quantity: 1 }] }),
      adminId,
      key(),
    );
    expect(Number(hiddenOrder.order.total)).toBe(150);

    const withVariant = await prisma.product.create({
      data: {
        name: `MO variant ${runId}`,
        slug: `${runId}-variant`,
        sku: `${runId}-variant`,
        price: 100,
        stockQuantity: 5,
        isActive: false,
      },
    });
    const variant = await prisma.productVariant.create({
      data: {
        productId: withVariant.id,
        name: "Old size",
        sku: `${runId}-old-size`,
        price: 100,
        stockQuantity: 3,
        attributes: "{}",
        isActive: false,
      },
    });

    const variantOrder = await createManualOrderWithIdempotency(
      baseInput({
        expectedTotal: 150,
        items: [{ productId: withVariant.id, variantId: variant.id, quantity: 1 }],
      }),
      adminId,
      key(),
    );
    expect(variantOrder.order.items[0]!.variantId).toBe(variant.id);
  });

  test("moderator cannot override price/fee/discount -> 403", async () => {
    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 150, discountAmount: 10, discountReason: "x" }),
        moderatorId,
        key(),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 150, items: [{ productId, quantity: 1, unitPrice: 50 }] }),
        moderatorId,
        key(),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 180, shippingCost: 80 }),
        moderatorId,
        key(),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  test("discount above the goods total is rejected (TC-11)", async () => {
    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 50, discountAmount: 150, discountReason: "too much" }),
        adminId,
        key(),
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  test("discount above 0 requires a reason (TC-11)", async () => {
    await expect(
      createManualOrderWithIdempotency(
        baseInput({ expectedTotal: 110, discountAmount: 10 }),
        adminId,
        key(),
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  test("zero final total is allowed when discount clears the goods (TC-11)", async () => {
    const { order } = await createManualOrderWithIdempotency(
      baseInput({
        expectedTotal: 0,
        discountAmount: 100,
        discountReason: "full waiver",
        shippingCost: 0,
      }),
      adminId,
      key(),
    );
    expect(Number(order.total)).toBe(0);
  });

  test("promo code is accepted but ignored (TC-16)", async () => {
    const { order } = await createManualOrderWithIdempotency(
      baseInput({ expectedTotal: 150, promoCode: "SAVE10" }),
      adminId,
      key(),
    );
    expect(order.promoCodeId).toBeNull();
  });
});
