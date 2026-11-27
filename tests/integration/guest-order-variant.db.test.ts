/**
 * Spec 051 §7.6: a guest order's variant must belong to the item's own product, because the variant's price is
 * what gets charged. Without the check, one product could be ordered at the price of another product's variant.
 */
import { jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { createOrder } from "@services/order.service.js";
import type { CreateOrderData } from "@validators/order.validator.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(60_000);
announceSkippedDbSuite("guest-order-variant.db");

describeDb("Guest order: the variant belongs to the product", () => {
  const runId = `gov${Date.now().toString(36)}`;
  const email = `${runId}@example.test`;
  const address = {
    fullName: "Variant Test Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "7 Variant Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };
  const ids = { dear: "", cheap: "", dearOption: "", cheapOption: "" };

  const makeProduct = async (key: string, price: number) => {
    const product = await prisma.product.create({
      data: {
        name: `Ownership ${key} ${runId}`,
        slug: `${runId}-${key}`,
        sku: `${runId}-${key}`,
        price,
        stockQuantity: 10,
      },
    });
    const variant = await prisma.productVariant.create({
      data: {
        productId: product.id,
        name: key,
        sku: `${runId}-v-${key}`,
        price,
        stockQuantity: 10,
        attributes: "{}",
      },
    });
    return [product.id, variant.id] as const;
  };

  const order = (productId: string, variantId: string) =>
    createOrder({
      shippingAddress: address,
      paymentMethod: "COD",
      sameAsShipping: true,
      createAccount: false,
      guestEmail: email,
      guestPhone: address.phoneNumber,
      guestFullName: address.fullName,
      items: [{ productId, variantId, quantity: 1 }],
    } as CreateOrderData);

  const state = async () => [
    await prisma.order.count({ where: { guestEmail: email } }),
    (await prisma.productVariant.findUniqueOrThrow({ where: { id: ids.cheapOption } }))
      .stockQuantity,
    (await prisma.product.findUniqueOrThrow({ where: { id: ids.dear } })).stockQuantity,
  ];

  beforeAll(async () => {
    await DatabaseClient.connect();
    [ids.dear, ids.dearOption] = await makeProduct("dear", 8000);
    [ids.cheap, ids.cheapOption] = await makeProduct("cheap", 50);
  });

  afterAll(async () => {
    try {
      const orders = await prisma.order.findMany({
        where: { guestEmail: email },
        select: { id: true },
      });
      const orderIds = orders.map((row) => row.id);
      await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.emailLog.deleteMany({ where: { email } });
      await prisma.product.deleteMany({ where: { slug: { startsWith: runId } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("refuses another product's variant, writing nothing and moving no stock", async () => {
    const before = await state();
    await expect(order(ids.dear, ids.cheapOption)).rejects.toMatchObject({ statusCode: 400 });
    expect(await state()).toEqual(before);
  });

  it("still accepts the product's own variant, at that variant's price", async () => {
    await order(ids.dear, ids.dearOption);
    const line = await prisma.orderItem.findFirstOrThrow({ where: { productId: ids.dear } });
    expect([line.variantId, Number(line.unitPrice)]).toEqual([ids.dearOption, 8000]);
  });
});
