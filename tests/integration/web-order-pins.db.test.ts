/**
 * Spec 061 B1b: what the web checkout stores and refuses, for guests and for signed-in customers, pinned before its
 * steps move onto the functions shared with manual orders. The snapshot holds every column of the order, its lines and
 * the answer; ids and times are replaced. Local test database only.
 */
import { jest, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { createOrder } from "@services/order.service.js";
import { clearStoreSettingsCache } from "@services/store-settings.service.js";
import { FEATURES } from "@config/features.js";
import type { CreateOrderData } from "@validators/order.validator.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import {
  DEAL_LOCK_WAIT_MS,
  acquireDealStateLock,
  releaseDealStateLock,
} from "../helpers/shared-deal-state-lock.js";

jest.setTimeout(120_000);
const SUITE = "web-order-pins.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const run = `wop${Date.now().toString(36)}`;
  const address = {
    fullName: "Pin Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "9 Pin Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };

  /** Every id this suite makes, so the snapshot can name it */
  const labels = new Map<string, string>();
  const named = <T extends { id: string }>(label: string, row: T): T => {
    labels.set(row.id, `<${label}>`);
    return row;
  };
  const ids: Record<string, string> = {};
  const savedSettings: Array<{ key: string; value: string }> = [];
  const settingKeys = [
    FEATURES.giftWrap.key,
    FEATURES.giftWrap.setting.key,
    FEATURES.timedSales.key,
    FEATURES.quantityDeals.key,
    FEATURES.spendAndSave.key,
  ];

  const VOLATILE = new Set([
    "createdAt",
    "updatedAt",
    "orderNumber",
    "displayNumber",
    "startDate",
    "endDate",
    "nameKey",
  ]);
  const normalise = (value: unknown): unknown => {
    const walk = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === "object") {
        return Object.fromEntries(
          Object.entries(v)
            .filter(([key]) => !VOLATILE.has(key))
            .map(([key, x]) => [
              key,
              (key === "id" || key === "orderId") && typeof x === "string" && !labels.has(x)
                ? "<new id>"
                : walk(x),
            ]),
        );
      }
      if (typeof v !== "string") return v;
      return (labels.get(v) ?? v).split(run).join("RUN");
    };
    return walk(JSON.parse(JSON.stringify(value)) as unknown);
  };

  const product = async (key: string, data: Record<string, unknown> = {}) => {
    const row = named(
      key,
      await prisma.product.create({
        data: {
          name: `Pin ${key} ${run}`,
          slug: `${run}-${key}`,
          sku: `${run}-${key}`,
          price: 1000,
          stockQuantity: 50,
          ...data,
        },
      }),
    );
    ids[key] = row.id;
    return row;
  };
  const option = async (key: string, productKey: string, data: Record<string, unknown> = {}) => {
    const row = named(
      key,
      await prisma.productVariant.create({
        data: {
          productId: ids[productKey]!,
          name: `Pin ${key}`,
          sku: `${run}-${key}`,
          price: 1200,
          stockQuantity: 20,
          attributes: JSON.stringify({ size: "L" }),
          ...data,
        },
      }),
    );
    ids[key] = row.id;
  };
  const method = async (key: string, data: Record<string, unknown>) => {
    ids[key] = named(
      key,
      await prisma.shippingMethod.create({
        data: {
          name: `Pin ${key} ${run}`,
          code: `${run}-${key}`,
          duration: "2 days",
          baseCost: 200,
          ...data,
        },
      }),
    ).id;
  };
  const customer = async (key: string) => {
    const user = named(
      key,
      await prisma.user.create({
        data: { email: `${run}-${key}@example.test`, password: "x", fullName: "Pin Customer" },
      }),
    );
    return user.id;
  };
  type CartLine = {
    productId: string;
    variantId?: string | null;
    quantity: number;
    giftWrap?: boolean;
    giftMessage?: string;
  };
  const cartFor = async (userId: string, lines: CartLine[]) => {
    const cart = await prisma.cart.upsert({ where: { userId }, update: {}, create: { userId } });
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    for (const line of lines) await prisma.cartItem.create({ data: { cartId: cart.id, ...line } });
    return cart.id;
  };

  let counter = 0;
  const guest = (over: Partial<CreateOrderData> = {}): CreateOrderData => ({
    shippingAddress: { ...address },
    paymentMethod: "COD",
    sameAsShipping: true,
    createAccount: false,
    guestEmail: `${run}-g${(counter += 1)}@example.test`,
    guestPhone: "+923005556667",
    guestFullName: "Pin Buyer",
    shippingMethodId: ids.flat!,
    items: [{ productId: ids.plain!, quantity: 1 }],
    ...over,
  });
  const signedIn = (over: Partial<CreateOrderData> = {}): CreateOrderData => ({
    shippingAddress: { ...address },
    paymentMethod: "COD",
    sameAsShipping: true,
    createAccount: false,
    shippingMethodId: ids.flat!,
    ...over,
  });

  const orderCount = () =>
    prisma.order.count({ where: { shippingAddress: { equals: JSON.stringify(address) } } });
  const stock = async () => {
    const products = await prisma.product.findMany({ where: { slug: { startsWith: run } } });
    const variants = await prisma.productVariant.findMany({ where: { sku: { startsWith: run } } });
    return Object.fromEntries(
      [...products, ...variants]
        .map((row) => [labels.get(row.id)!, row.stockQuantity] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  };

  /** The order is refused with a 400 or 404, nothing is written and no stock moves */
  const refused = async (attempt: () => Promise<unknown>) => {
    const before = { orders: await orderCount(), stock: await stock() };
    const error = await attempt().then(
      () => {
        throw new Error("the order was accepted");
      },
      (e: unknown) =>
        e as { message: string; statusCode: number; code?: string; details?: unknown },
    );
    expect({ orders: await orderCount(), stock: await stock() }).toEqual(before);
    return normalise({
      statusCode: error.statusCode,
      message: error.message,
      code: error.code,
      details: error.details,
    });
  };

  beforeAll(async () => {
    await DatabaseClient.connect();
    await acquireDealStateLock();
    savedSettings.push(
      ...(await prisma.storeSetting.findMany({
        where: { key: { in: settingKeys } },
        select: { key: true, value: true },
      })),
    );
    await prisma.storeSetting.deleteMany({ where: { key: { in: settingKeys } } });
    await prisma.storeSetting.createMany({
      data: [
        { key: FEATURES.giftWrap.key, value: "true" },
        { key: FEATURES.giftWrap.setting.key, value: "75" },
        { key: FEATURES.timedSales.key, value: "true" },
        { key: FEATURES.quantityDeals.key, value: "false" },
        { key: FEATURES.spendAndSave.key, value: "false" },
      ],
    });
    clearStoreSettingsCache();

    const brand = named(
      "brand",
      await prisma.brand.create({
        data: { name: `Pin ${run}`, nameKey: `pin ${run}`, slug: `${run}-brand` },
      }),
    );
    await product("plain", { giftWrapAvailable: true });
    await product("branded", { price: 500, brandId: brand.id, giftWrapAvailable: false });
    await product("unwrappable", { giftWrapAvailable: false });
    await product("hidden", { isActive: false });
    await product("scarce", { stockQuantity: 3 });
    await product("five", { stockQuantity: 5 });
    await product("sized", { giftWrapAvailable: true });
    await option("large", "sized");
    await option("last2", "sized", { stockQuantity: 2 });
    await option("five-option", "sized", { stockQuantity: 5 });
    await option("retired", "sized", { isActive: false });
    await product("other");
    await option("others-option", "other");

    await method("flat", {});
    await method("conditional", { freeShippingThreshold: 100000, conditionalCost: 150 });
    await method("no-conditional", { freeShippingThreshold: 100000 });
    await method("free-over", { freeShippingThreshold: 900, conditionalCost: 150 });
    await method("closed", { isActive: false });

    named(
      "sale",
      await prisma.sale.create({
        data: {
          name: `Pin brand sale ${run}`,
          value: 20,
          targets: { brands: [brand.id] },
          startsAt: new Date(Date.now() - 60_000),
          endsAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      }),
    );
    ids.promo = named(
      "promo",
      await prisma.promoCode.create({
        data: {
          code: run.toUpperCase(),
          discountType: "PERCENTAGE",
          discountValue: 10,
          startDate: new Date(Date.now() - 60_000),
          endDate: new Date(Date.now() + 60 * 60 * 1000),
        },
      }),
    ).id;
    labels.set(run.toUpperCase(), "<CODE>");
  }, DEAL_LOCK_WAIT_MS);

  beforeEach(() => clearStoreSettingsCache());

  afterAll(async () => {
    try {
      const orders = await prisma.order.findMany({
        where: { shippingAddress: { equals: JSON.stringify(address) } },
        select: { id: true, displayNumber: true },
      });
      await prisma.emailLog.deleteMany({
        where: {
          OR: [
            { email: { startsWith: run } },
            ...orders.map((o) => ({ subject: { contains: o.displayNumber } })),
          ],
        },
      });
      await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
      await prisma.draftOrder.deleteMany({ where: { guestEmail: { startsWith: run } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: run } } });
      await prisma.sale.deleteMany({ where: { name: { contains: run } } });
      await prisma.promoCode.deleteMany({ where: { code: run.toUpperCase() } });
      await prisma.product.deleteMany({ where: { slug: { startsWith: run } } });
      await prisma.brand.deleteMany({ where: { slug: { startsWith: run } } });
      await prisma.shippingMethod.deleteMany({ where: { code: { startsWith: run } } });
      await prisma.storeSetting.deleteMany({ where: { key: { in: settingKeys } } });
      for (const row of savedSettings) await prisma.storeSetting.create({ data: row });
      clearStoreSettingsCache();
    } finally {
      await releaseDealStateLock();
      await DatabaseClient.disconnect();
    }
  });

  const mixedLines = () => [
    { productId: ids.sized!, variantId: ids.large!, quantity: 2 },
    {
      productId: ids.plain!,
      quantity: 3,
      giftWrap: true,
      giftMessage: "  Happy\n\nbirthday  ",
    },
    { productId: ids.branded!, quantity: 2 },
  ];
  const stored = async (orderId: string) => {
    const row = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: { orderBy: { productName: "asc" } }, payment: true },
    });
    labels.set(row.id, "<order>");
    return normalise(row);
  };

  it("guest: a mixed order is stored and answered in full", async () => {
    const data = guest({
      items: mixedLines(),
      shippingMethodId: ids.conditional!,
      promoCode: run.toUpperCase(),
      notes: "Ring twice",
    });
    await prisma.draftOrder.create({
      data: {
        guestEmail: data.guestEmail!,
        shippingAddress: "{}",
        billingAddress: "{}",
        items: [],
        paymentMethod: "COD",
        subtotal: 1,
        total: 1,
        resumeTokenHash: `${run}-draft`,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const answer = await createOrder(data);
    expect(await stored(answer.id)).toMatchSnapshot("stored");
    expect(normalise(answer)).toMatchSnapshot("answer");
    expect(await stock()).toMatchSnapshot("stock");
    expect(await prisma.draftOrder.count({ where: { guestEmail: data.guestEmail! } })).toBe(0);
    expect(
      (await prisma.promoCode.findUniqueOrThrow({ where: { id: ids.promo! } })).usageCount,
    ).toBe(1);
  });

  it("signed in: the cart becomes the same order, a stored wrap that is not allowed is dropped", async () => {
    const userId = await customer("buyer");
    const cartId = await cartFor(userId, [
      ...mixedLines(),
      { productId: ids.unwrappable!, quantity: 1, giftWrap: true, giftMessage: "no" },
    ]);
    const answer = await createOrder(signedIn({ shippingMethodId: ids.conditional! }), userId);
    expect(await stored(answer.id)).toMatchSnapshot("stored");
    expect(normalise(answer)).toMatchSnapshot("answer");
    expect(await stock()).toMatchSnapshot("stock");
    expect(await prisma.cartItem.count({ where: { cartId } })).toBe(0);
  });

  it("guest who asks for an account: the order belongs to the new account", async () => {
    const data = guest({ createAccount: true, password: "StrongPass1!" });
    const answer = await createOrder(data);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: data.guestEmail! } });
    labels.set(user.id, "<new account>");
    expect(await stored(answer.id)).toMatchSnapshot("stored");
    expect(user).toMatchObject({
      fullName: "Pin Buyer",
      phoneNumber: "+923005556667",
      emailVerified: false,
    });
  });

  it("separate billing address is stored as given", async () => {
    const billing = { ...address, fullName: "Pin Payer" };
    const answer = await createOrder(guest({ sameAsShipping: false, billingAddress: billing }));
    expect(answer.billingAddress).toEqual(billing);
    expect(answer.shippingAddress).toEqual(address);
  });

  it.each([
    ["flat", 200],
    ["conditional", 150],
    ["no-conditional", 200],
    ["free-over", 0],
  ])("delivery %s costs %i", async (key, cost) => {
    const answer = await createOrder(guest({ shippingMethodId: ids[key]! }));
    expect(Number(answer.shippingCost)).toBe(cost);
    expect(Number(answer.total)).toBe(1000 + cost);
    expect(answer.shippingMethodId).toBe(ids[key]);
  });

  it.each([
    ["unknown", () => "no-such-method"],
    ["closed", () => ids.closed!],
  ])("delivery: an %s method is refused", async (_name, id) => {
    expect(await refused(() => createOrder(guest({ shippingMethodId: id() })))).toMatchSnapshot();
  });

  it("a total that does not match is refused", async () => {
    expect(await refused(() => createOrder(guest({ expectedTotal: 999 })))).toMatchSnapshot();
  });

  const guestRefusals: Array<[string, () => CreateOrderData["items"]]> = [
    ["an unknown product", () => [{ productId: "no-such-product", quantity: 1 }]],
    ["a hidden product", () => [{ productId: ids.hidden!, quantity: 1 }]],
    [
      "another product's option",
      () => [{ productId: ids.sized!, variantId: ids["others-option"]!, quantity: 1 }],
    ],
    ["a retired option", () => [{ productId: ids.sized!, variantId: ids.retired!, quantity: 1 }]],
    [
      "more of an option than there is",
      () => [{ productId: ids.sized!, variantId: ids.last2!, quantity: 3 }],
    ],
    ["no option for a product with options", () => [{ productId: ids.sized!, quantity: 1 }]],
    ["more of a product than there is", () => [{ productId: ids.scarce!, quantity: 4 }]],
    [
      "wrap on a product without it",
      () => [{ productId: ids.unwrappable!, quantity: 1, giftWrap: true }],
    ],
    [
      "two lines that together take more than there is",
      () => [
        { productId: ids.five!, quantity: 3 },
        { productId: ids.five!, quantity: 3 },
      ],
    ],
    [
      "two option lines that together take more than there is",
      () => [
        { productId: ids.sized!, variantId: ids["five-option"]!, quantity: 3 },
        { productId: ids.sized!, variantId: ids["five-option"]!, quantity: 3 },
      ],
    ],
  ];
  it.each(guestRefusals)("guest: refuses %s", async (_name, items) => {
    expect(await refused(() => createOrder(guest({ items: items() })))).toMatchSnapshot();
  });

  const cartRefusals: Array<[string, () => CartLine[]]> = [
    ["an empty cart", () => []],
    ["a hidden product", () => [{ productId: ids.hidden!, quantity: 1 }]],
    [
      "an option that is gone",
      () => [{ productId: ids.sized!, variantId: "no-such-option", quantity: 1 }],
    ],
    [
      "another product's option",
      () => [{ productId: ids.sized!, variantId: ids["others-option"]!, quantity: 1 }],
    ],
    ["a retired option", () => [{ productId: ids.sized!, variantId: ids.retired!, quantity: 1 }]],
    [
      "more of an option than there is",
      () => [{ productId: ids.sized!, variantId: ids.last2!, quantity: 3 }],
    ],
    ["no option for a product with options", () => [{ productId: ids.sized!, quantity: 1 }]],
    ["more of a product than there is", () => [{ productId: ids.scarce!, quantity: 4 }]],
    [
      "two lines that together take more than there is",
      () => [
        { productId: ids.five!, quantity: 3 },
        { productId: ids.five!, quantity: 3 },
      ],
    ],
  ];
  it.each(cartRefusals)("signed in: refuses %s", async (_name, lines) => {
    const userId = await customer(`c${(counter += 1)}`);
    const cartId = await cartFor(userId, lines());
    expect(await refused(() => createOrder(signedIn(), userId))).toMatchSnapshot();
    expect(await prisma.cartItem.count({ where: { cartId } })).toBe(lines().length);
  });
});
