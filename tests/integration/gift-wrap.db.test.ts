/**
 * Gift wrap, end to end at the service level (spec 047) — a real database, a real `createOrder`.
 *
 * What must hold:
 *  · the feature is behind a database switch: OFF → an explicit request for wrap is refused, nothing is written;
 *  · the fee is applied by the server, once per product line whatever the quantity, and added to the total
 *    on its own (`giftWrapTotal`) — never mixed into the goods subtotal;
 *  · the fee is a snapshot: changing it later does not alter an old order;
 *  · a product that does not allow wrap refuses it;
 *  · staff can mark a line wrapped (and only a wrapped-type line);
 *  · the message is cleaned and capped at 120 characters.
 * The two shop settings the suite changes are put back exactly as they were.
 */

import { jest } from "@jest/globals";
import type { CreateOrderData } from "@validators/order.validator.js";
import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";
import {
  DEAL_LOCK_WAIT_MS,
  acquireDealStateLock,
  releaseDealStateLock,
} from "../helpers/shared-deal-state-lock.js";

jest.setTimeout(90_000);
announceSkippedDbSuite("gift-wrap.db");

const { default: DatabaseClient, prisma } = await import("@config/database.js");
const { createOrder, setOrderItemWrapped, getAllOrders } =
  await import("@services/order.service.js");
const { updateFeature, clearStoreSettingsCache } =
  await import("@services/store-settings.service.js");
const { createOrderSchema } = await import("@validators/order.validator.js");
const { FEATURES } = await import("@config/features.js");

const RUN = `giftwrap${Date.now()}`;
const EMAIL_PREFIX = `${RUN}-`;
const UNIT_PRICE = 1000;
const STOCK = 20;

const address = {
  fullName: "Gift Wrap Buyer",
  phoneNumber: "+923005556667",
  addressLine1: "9 Wrap Lane",
  city: "Karachi",
  state: "Sindh",
  postalCode: "75000",
  country: "Pakistan",
};

let wrappableId = "";
let plainId = "";
let counter = 0;
let saved: Array<{ key: string; value: string }> = [];
const createdDisplayNumbers: string[] = [];

const payload = (items: CreateOrderData["items"]): CreateOrderData => ({
  shippingAddress: { ...address },
  billingAddress: { ...address },
  paymentMethod: "COD",
  sameAsShipping: true,
  createAccount: false,
  guestEmail: `${EMAIL_PREFIX}${(counter += 1)}@example.test`,
  guestPhone: "+923005556667",
  guestFullName: "Gift Wrap Buyer",
  items,
});

const place = async (items: CreateOrderData["items"]) => {
  const order = await createOrder(payload(items));
  createdDisplayNumbers.push(order.displayNumber);
  return order;
};

const stockOf = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;

/**
 * The order total with any spend-and-save saving added back. Spend deals are store-wide, and other DB suites
 * (basket-quote, basket-integrations, basket-deals-api) create them while this file runs in a parallel worker, so an
 * order here can pick one up at random (spec 060 §9). Only a spend deal may explain a difference: its saving is in
 * `discountAmount` with `spendDealName` set.
 */
const totalBeforeSpendDeal = (order: {
  total: unknown;
  discountAmount: unknown;
  spendDealName: string | null;
}) => {
  const saving = Number(order.discountAmount);
  if (saving !== 0) expect(order.spendDealName).toBeTruthy();
  return Number(order.total) + saving;
};

beforeAll(async () => {
  if (!dbTestsAvailable()) return;
  await DatabaseClient.connect();
  // The gift wrap switch is shop-wide: take turns with the other suites that change shop settings
  await acquireDealStateLock();

  saved = await prisma.storeSetting.findMany({
    where: { key: { in: [FEATURES.giftWrap.key, FEATURES.giftWrap.setting.key] } },
    select: { key: true, value: true },
  });

  const base = {
    price: String(UNIT_PRICE),
    stockQuantity: STOCK,
    isActive: true,
    description: "gift wrap fixture",
  };
  wrappableId = (
    await prisma.product.create({
      data: {
        ...base,
        name: "Wrap Widget",
        slug: `${RUN}-a`,
        sku: `${RUN}-A`,
        giftWrapAvailable: true,
      },
    })
  ).id;
  plainId = (
    await prisma.product.create({
      data: {
        ...base,
        name: "No-Wrap Widget",
        slug: `${RUN}-b`,
        sku: `${RUN}-B`,
        giftWrapAvailable: false,
      },
    })
  ).id;
}, DEAL_LOCK_WAIT_MS);

afterAll(async () => {
  if (!dbTestsAvailable()) return;

  const orders = await prisma.order.findMany({
    where: { guestEmail: { startsWith: EMAIL_PREFIX } },
    select: { id: true },
  });
  const ids = orders.map((o) => o.id);
  if (ids.length > 0) {
    await prisma.payment.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.orderItem.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.emailLog.deleteMany({
    where: {
      OR: [
        { email: { startsWith: EMAIL_PREFIX } },
        ...createdDisplayNumbers.map((n) => ({ subject: { contains: n } })),
      ],
    },
  });
  await prisma.product.deleteMany({ where: { id: { in: [wrappableId, plainId] } } });

  // Put the shop settings back exactly as they were
  const keys = [FEATURES.giftWrap.key, FEATURES.giftWrap.setting.key];
  await prisma.storeSetting.deleteMany({ where: { key: { in: keys } } });
  for (const row of saved) await prisma.storeSetting.create({ data: row });
  clearStoreSettingsCache();
  await releaseDealStateLock();
  await DatabaseClient.disconnect();
}, 90_000);

describeDb("gift wrap placement (spec 047)", () => {
  it("refuses a wrap request while the feature is switched off, and writes nothing", async () => {
    await updateFeature("giftWrap", { enabled: false }, "test-admin");
    const stockBefore = await stockOf(wrappableId);

    await expect(place([{ productId: wrappableId, quantity: 1, giftWrap: true }])).rejects.toThrow(
      "not available right now",
    );

    expect(await stockOf(wrappableId)).toBe(stockBefore);
    expect(await prisma.order.count({ where: { guestEmail: { startsWith: EMAIL_PREFIX } } })).toBe(
      0,
    );
  });

  it("an order without wrap is unaffected, whatever the switch", async () => {
    const order = await place([{ productId: wrappableId, quantity: 2 }]);
    expect(Number(order.giftWrapTotal)).toBe(0);
    expect(totalBeforeSpendDeal(order)).toBe(2 * UNIT_PRICE);
    expect(order.items.every((i) => i.giftWrap === false && Number(i.giftWrapFee) === 0)).toBe(
      true,
    );
  });

  it("charges the fee once per line (not per unit), on top of the goods, as its own amount", async () => {
    await updateFeature("giftWrap", { enabled: true, settingValue: 200 }, "test-admin");

    const order = await place([
      {
        productId: wrappableId,
        quantity: 3,
        giftWrap: true,
        giftMessage: "  Happy\n birthday   Sara!  ",
      },
    ]);

    expect(Number(order.subtotal)).toBe(3 * UNIT_PRICE);
    expect(Number(order.giftWrapTotal)).toBe(200);
    expect(totalBeforeSpendDeal(order)).toBe(3 * UNIT_PRICE + 200);
    const [line] = order.items;
    expect(line!.giftWrap).toBe(true);
    expect(Number(line!.giftWrapFee)).toBe(200);
    expect(line!.giftMessage).toBe("Happy birthday Sara!");
    expect(line!.wrappedAt).toBeNull();
  });

  it("two wrapped lines = two fees", async () => {
    const wrappable2 = await prisma.product.create({
      data: {
        name: "Wrap Widget 2",
        slug: `${RUN}-c`,
        sku: `${RUN}-C`,
        price: "500",
        stockQuantity: 5,
        isActive: true,
        giftWrapAvailable: true,
      },
    });
    try {
      const order = await place([
        { productId: wrappableId, quantity: 1, giftWrap: true },
        { productId: wrappable2.id, quantity: 1, giftWrap: true },
      ]);
      expect(Number(order.giftWrapTotal)).toBe(400);
      expect(totalBeforeSpendDeal(order)).toBe(UNIT_PRICE + 500 + 400);
    } finally {
      await prisma.orderItem.deleteMany({ where: { productId: wrappable2.id } });
      await prisma.product.delete({ where: { id: wrappable2.id } });
    }
  });

  it("keeps the fee charged at purchase when the owner changes it later", async () => {
    const order = await place([{ productId: wrappableId, quantity: 1, giftWrap: true }]);
    await updateFeature("giftWrap", { settingValue: 350 }, "test-admin");

    const reread = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
    expect(Number(reread.giftWrapTotal)).toBe(200);
    expect(Number(reread.items[0]!.giftWrapFee)).toBe(200);

    const next = await place([{ productId: wrappableId, quantity: 1, giftWrap: true }]);
    expect(Number(next.giftWrapTotal)).toBe(350);
    await updateFeature("giftWrap", { settingValue: 200 }, "test-admin");
  });

  it("refuses wrap on a product that does not allow it", async () => {
    await expect(place([{ productId: plainId, quantity: 1, giftWrap: true }])).rejects.toThrow(
      'not available for "No-Wrap Widget"',
    );
  });

  it("lets staff mark a wrapped line as wrapped, and only a wrapped line", async () => {
    const wrapped = await place([{ productId: wrappableId, quantity: 1, giftWrap: true }]);
    const plain = await place([{ productId: wrappableId, quantity: 1 }]);

    const done = await setOrderItemWrapped(wrapped.id, wrapped.items[0]!.id, true);
    expect(done.wrappedAt).toBeInstanceOf(Date);
    const undone = await setOrderItemWrapped(wrapped.id, wrapped.items[0]!.id, false);
    expect(undone.wrappedAt).toBeNull();

    await expect(setOrderItemWrapped(plain.id, plain.items[0]!.id, true)).rejects.toThrow(
      "not ordered with gift wrap",
    );
    await expect(setOrderItemWrapped(wrapped.id, "does-not-exist", true)).rejects.toThrow(
      "not found",
    );
  });

  it("admin order list: giftWrap=pending returns only orders with a wrap still to do, on orders still to be sent", async () => {
    await updateFeature("giftWrap", { enabled: true }, "test-admin");
    const setStatus = (id: string, status: "CONFIRMED" | "CANCELLED" | "SHIPPED") =>
      prisma.order.update({ where: { id }, data: { status } });

    const todo = await place([{ productId: wrappableId, quantity: 1, giftWrap: true }]);
    const done = await place([{ productId: wrappableId, quantity: 1, giftWrap: true }]);
    const plain = await place([{ productId: wrappableId, quantity: 1 }]);
    const cancelled = await place([{ productId: wrappableId, quantity: 1, giftWrap: true }]);
    const shipped = await place([{ productId: wrappableId, quantity: 1, giftWrap: true }]);
    await setOrderItemWrapped(done.id, done.items[0]!.id, true);
    for (const o of [todo, done, plain]) await setStatus(o.id, "CONFIRMED");
    await setStatus(cancelled.id, "CANCELLED");
    await setStatus(shipped.id, "SHIPPED");

    const ours = new Set([todo.id, done.id, plain.id, cancelled.id, shipped.id]);
    const idsFor = async (query: Record<string, unknown>) =>
      (
        await getAllOrders({
          page: 1,
          limit: 100,
          sortBy: "createdAt",
          sortOrder: "desc",
          ...query,
        } as never)
      ).orders
        .map((o) => o.id)
        .filter((id) => ours.has(id));

    expect((await idsFor({ giftWrap: "any" })).sort()).toEqual(
      [todo.id, done.id, cancelled.id, shipped.id].sort(),
    );
    expect(await idsFor({ giftWrap: "pending" })).toEqual([todo.id]);
    expect(await idsFor({ giftWrap: "pending", status: "CONFIRMED" })).toEqual([todo.id]);
    expect(await idsFor({ giftWrap: "pending", status: "SHIPPED" })).toEqual([]);
    expect((await idsFor({})).sort()).toEqual([...ours].sort());

    // Marking the last wrap done takes the order off the list
    await setOrderItemWrapped(todo.id, todo.items[0]!.id, true);
    expect(await idsFor({ giftWrap: "pending" })).toEqual([]);

    // The dashboard counts the same orders by the same rule
    const { getDashboardOverview } = await import("@services/dashboard-overview.service.js");
    const before = (await getDashboardOverview(7)).attention.giftWrapsToDo;
    await setOrderItemWrapped(todo.id, todo.items[0]!.id, false);
    expect((await getDashboardOverview(7)).attention.giftWrapsToDo).toBe(before + 1);
  });

  it("the request schema caps the message at 120 characters and cleans control characters", () => {
    // A complete request, so that only the message can make it fail
    const request = (lines: Parameters<typeof payload>[0]) => ({
      ...payload(lines),
      shippingMethodId: "any-delivery-method",
    });
    const base = request([
      { productId: wrappableId, quantity: 1, giftWrap: true, giftMessage: "x".repeat(121) },
    ]);
    expect(createOrderSchema.safeParse(base).success).toBe(false);

    const ok = createOrderSchema.safeParse(
      request([
        { productId: wrappableId, quantity: 1, giftWrap: true, giftMessage: "a\u0000b\n\nc" },
      ]),
    );
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.items![0]!.giftMessage).toBe("a b c");
  });
});
