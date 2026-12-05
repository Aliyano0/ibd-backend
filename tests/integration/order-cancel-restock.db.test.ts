/**
 * Spec 051 §7.8: cancelling an order puts its stock back **once**, whichever screen cancels it. The admin status
 * menu used to change the status and leave the stock taken, and neither path stopped two requests from both acting.
 */
import { jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { cancelOrder, createOrder, updateOrderStatus } from "@services/order.service.js";
import type { CreateOrderData, UpdateOrderStatusData } from "@validators/order.validator.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("order-cancel-restock.db");

describeDb("Cancelling an order restores its stock once", () => {
  const runId = `ocr${Date.now().toString(36)}`;
  const email = `${runId}@example.test`;
  const address = {
    fullName: "Restock Test Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "9 Restock Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };
  const ids = { sized: "", option: "", plain: "" };

  const makeProduct = (key: string) =>
    prisma.product.create({
      data: {
        name: `Restock ${key} ${runId}`,
        slug: `${runId}-${key}`,
        sku: `${runId}-${key}`,
        price: 100,
        stockQuantity: 50,
      },
    });

  /** [the option's stock, the sized product's own stock, the plain product's stock] */
  const stock = async () => [
    (await prisma.productVariant.findUniqueOrThrow({ where: { id: ids.option } })).stockQuantity,
    (await prisma.product.findUniqueOrThrow({ where: { id: ids.sized } })).stockQuantity,
    (await prisma.product.findUniqueOrThrow({ where: { id: ids.plain } })).stockQuantity,
  ];
  const full = [50, 50, 50];
  const taken = [48, 50, 47];

  /**
   * A real guest order: 2 of the sized product's option and 3 of the plain product. The id is the one the order was
   * given: looking up "the newest order" picks an older, already cancelled one when the machine's clock steps back.
   */
  const placeOrder = async () => {
    const placed = await createOrder({
      shippingAddress: address,
      paymentMethod: "COD",
      sameAsShipping: true,
      createAccount: false,
      guestEmail: email,
      guestPhone: address.phoneNumber,
      guestFullName: address.fullName,
      items: [
        { productId: ids.sized, variantId: ids.option, quantity: 2 },
        { productId: ids.plain, quantity: 3 },
      ],
    } as CreateOrderData);
    return placed.id;
  };

  const setStatus = (id: string, status: UpdateOrderStatusData["status"], notes?: string) =>
    updateOrderStatus(id, { status, ...(notes === undefined ? {} : { notes }) });
  const cancel = (id: string) => cancelOrder(id, "admin", { reason: "test" }, true);
  const read = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });

  const removeOrders = async () => {
    const orders = await prisma.order.findMany({
      where: { guestEmail: email },
      select: { id: true },
    });
    const orderIds = orders.map((row) => row.id);
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  };

  beforeAll(async () => {
    await DatabaseClient.connect();
    ids.sized = (await makeProduct("sized")).id;
    ids.plain = (await makeProduct("plain")).id;
    ids.option = (
      await prisma.productVariant.create({
        data: {
          productId: ids.sized,
          name: "2x3",
          sku: `${runId}-v`,
          price: 100,
          stockQuantity: 50,
          attributes: "{}",
        },
      })
    ).id;
  });

  beforeEach(async () => {
    await removeOrders();
    await prisma.productVariant.update({ where: { id: ids.option }, data: { stockQuantity: 50 } });
    await prisma.product.updateMany({
      where: { id: { in: [ids.sized, ids.plain] } },
      data: { stockQuantity: 50 },
    });
  });

  afterAll(async () => {
    try {
      await removeOrders();
      await prisma.emailLog.deleteMany({ where: { email } });
      await prisma.product.deleteMany({ where: { slug: { startsWith: runId } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("the status menu puts each line back where it was taken from, and records when", async () => {
    const id = await placeOrder();
    expect(await stock()).toEqual(taken);

    const updated = await setStatus(id, "CANCELLED");

    expect(updated.status).toBe("CANCELLED");
    expect(updated.items).toHaveLength(2);
    expect(await stock()).toEqual(full);
    expect((await read(id)).cancelledAt).toBeInstanceOf(Date);
  });

  it("restores stock for an order cancelled after it was confirmed or shipped", async () => {
    const id = await placeOrder();
    await setStatus(id, "CONFIRMED");
    await setStatus(id, "SHIPPED");
    expect(await stock()).toEqual(taken);

    await setStatus(id, "CANCELLED");

    expect(await stock()).toEqual(full);
  });

  it("saving a note on a cancelled order restores nothing more", async () => {
    const id = await placeOrder();
    await setStatus(id, "CANCELLED");

    await setStatus(id, "CANCELLED", "Customer changed their mind");

    expect((await read(id)).adminNotes).toBe("Customer changed their mind");
    expect(await stock()).toEqual(full);
  });

  it("a cancelled order cannot be cancelled or reopened again", async () => {
    const id = await placeOrder();
    await setStatus(id, "CANCELLED");

    await expect(cancel(id)).rejects.toMatchObject({ statusCode: 400 });
    await expect(setStatus(id, "PENDING")).rejects.toMatchObject({ statusCode: 400 });
    expect(await stock()).toEqual(full);
  });

  it("other status changes and notes leave stock alone", async () => {
    const id = await placeOrder();
    await setStatus(id, "CONFIRMED");
    await setStatus(id, "CONFIRMED", "Packed");
    await setStatus(id, "PROCESSING");

    expect((await read(id)).status).toBe("PROCESSING");
    expect(await stock()).toEqual(taken);
  });

  it.each([
    ["two status-menu cancellations", [(id: string) => setStatus(id, "CANCELLED")]],
    ["two cancel actions", [cancel]],
    ["one of each", [(id: string) => setStatus(id, "CANCELLED"), cancel]],
  ])("%s at the same moment restore stock once", async (_label, ways) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const before = await stock();
      const id = await placeOrder();

      const results = await Promise.allSettled([ways[0]!(id), ways[ways.length - 1]!(id)]);

      // The loser is told no (or, for the menu, finds it already cancelled and changes nothing)
      expect(results.some((result) => result.status === "fulfilled")).toBe(true);
      expect((await read(id)).status).toBe("CANCELLED");
      expect(await stock()).toEqual(before);
    }
  });

  it("a status change racing a cancellation never leaves a live order with its stock restored", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await removeOrders();
      const before = await stock();
      const id = await placeOrder();

      await Promise.allSettled([setStatus(id, "CONFIRMED"), setStatus(id, "CANCELLED")]);

      const cancelled = (await read(id)).status === "CANCELLED";
      const restored = JSON.stringify(await stock()) === JSON.stringify(before);
      expect(restored).toBe(cancelled);
      if (!cancelled) {
        await setStatus(id, "CANCELLED");
        expect(await stock()).toEqual(before);
      }
    }
  });
});
