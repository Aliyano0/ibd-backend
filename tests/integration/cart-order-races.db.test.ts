/** Spec 071 §5: carts and orders when things happen at the same moment, and accounts made at checkout */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from "@jest/globals";
import crypto from "crypto";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import { login } from "@services/auth.service.js";
import { addToCart, getCart, getOrCreateCart } from "@services/cart.service.js";
import { createOrder } from "@services/order.service.js";
import { createOrderSchema } from "@validators/order.validator.js";

jest.setTimeout(60_000);
const SUITE = "cart-order-races.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const tag = `071-race-${crypto.randomBytes(5).toString("hex")}`;
  let userId: string;
  let shippingMethodId: string;
  let count = 0;

  const product = (stockQuantity = 1000) => {
    const name = `${tag}-${++count}`;
    return prisma.product.create({
      data: { name, slug: name, sku: name, price: 100, stockQuantity },
    });
  };
  const promo = (limits: { usageLimit?: number; perUserLimit?: number }) =>
    prisma.promoCode.create({
      data: {
        code: `${tag}-${++count}`.toUpperCase(),
        discountType: "FIXED_AMOUNT",
        discountValue: 10,
        startDate: new Date(Date.now() - 60_000),
        endDate: new Date(Date.now() + 3_600_000),
        ...limits,
      },
    });
  const payload = (extra: object = {}) =>
    createOrderSchema.parse({
      shippingAddress: {
        fullName: "Race Tester",
        phoneNumber: "03001234567",
        addressLine1: "1 Race Street",
        city: "Karachi",
        state: "Sindh",
        postalCode: "75160",
      },
      sameAsShipping: true,
      paymentMethod: "COD",
      shippingMethodId,
      ...extra,
    });
  const guestOrder = (extra: object) =>
    createOrder(
      payload({
        guestEmail: `${tag}-g${++count}@example.test`,
        guestPhone: "03001234567",
        guestFullName: "Race Guest",
        ...extra,
      }),
    );
  const outcome = async (tries: Promise<unknown>[]) => {
    const results = await Promise.allSettled(tries);
    return {
      placed: results.filter((r) => r.status === "fulfilled").length,
      refusals: results.flatMap((r) =>
        r.status === "rejected" ? [(r.reason as Error).message] : [],
      ),
    };
  };

  beforeAll(async () => {
    await DatabaseClient.connect();
    userId = (
      await prisma.user.create({ data: { email: `${tag}@example.test`, fullName: "Race Tester" } })
    ).id;
    shippingMethodId = (
      await prisma.shippingMethod.create({
        data: { name: tag, code: tag, duration: "1 day", baseCost: 0 },
      })
    ).id;
  });
  beforeEach(() => prisma.cart.deleteMany({ where: { userId } }));
  afterAll(async () => {
    await prisma.order.deleteMany({ where: { shippingMethodId } });
    await prisma.shippingMethod.deleteMany({ where: { id: shippingMethodId } });
    await prisma.promoCode.deleteMany({ where: { code: { startsWith: tag.toUpperCase() } } });
    await prisma.product.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
    await DatabaseClient.disconnect();
  });

  it("one product added several times at once is one line with every piece", async () => {
    const { id: productId } = await product();
    await Promise.all([1, 2, 3].map((quantity) => addToCart(userId, { productId, quantity })));
    const { items } = await getCart(userId);
    expect(items.map((item) => item.quantity)).toEqual([6]);
  });

  it("joins lines that were doubled before, and counts them against the stock", async () => {
    const { id: productId } = await product(5);
    const cart = await getOrCreateCart(userId);
    await prisma.cartItem.createMany({
      data: [1, 2].map((quantity) => ({ cartId: cart.id, productId, quantity })),
    });
    await expect(addToCart(userId, { productId, quantity: 3 })).rejects.toThrow(
      "Only 2 additional",
    );
    await addToCart(userId, { productId, quantity: 2 });
    expect((await getCart(userId)).items.map((item) => item.quantity)).toEqual([5]);
  });

  it("an option in stock can be added when the product's own number is 0", async () => {
    const { id: productId } = await product(0);
    const variant = await prisma.productVariant.create({
      data: {
        productId,
        name: "Red",
        sku: `${tag}-red`,
        price: 100,
        stockQuantity: 2,
        attributes: "{}",
      },
    });
    const { items } = await addToCart(userId, { productId, variantId: variant.id, quantity: 2 });
    expect(items).toHaveLength(1);
    await expect(
      addToCart(userId, { productId, variantId: variant.id, quantity: 1 }),
    ).rejects.toThrow("Only 0 additional");
  });

  it("one cart ordered from two tabs is one order", async () => {
    const { id: productId } = await product();
    await addToCart(userId, { productId, quantity: 2 });
    const { placed, refusals } = await outcome([1, 2, 3].map(() => createOrder(payload(), userId)));
    expect(placed).toBe(1);
    for (const message of refusals) expect(message).toMatch(/Your cart changed|Cart is empty/);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity,
    ).toBe(998);
  });

  it("something added while the order is placed is ordered or still in the cart", async () => {
    const [first, late] = [await product(), await product()];
    for (let round = 0; round < 5; round++) {
      await prisma.cart.deleteMany({ where: { userId } });
      await addToCart(userId, { productId: first.id, quantity: 1 });
      const [order] = await Promise.all([
        createOrder(payload(), userId),
        new Promise((resolve) => setTimeout(resolve, round * 5)).then(() =>
          addToCart(userId, { productId: late.id, quantity: 1 }),
        ),
      ]);
      const inOrder = order.items.some((item) => item.productId === late.id);
      const inCart = (await getCart(userId)).items.some((item) => item.productId === late.id);
      expect([inOrder, inCart].filter(Boolean)).toHaveLength(1);
    }
  });

  it("a promo code is used no more often than allowed", async () => {
    const items = [{ productId: (await product()).id, quantity: 1 }];
    const code = await promo({ usageLimit: 2 });
    const { placed, refusals } = await outcome(
      [1, 2, 3, 4, 5].map(() => guestOrder({ items, promoCode: code.code })),
    );
    expect(placed).toBe(2);
    expect(new Set(refusals)).toEqual(new Set(["This promo code has reached its usage limit"]));
    expect((await prisma.promoCode.findUniqueOrThrow({ where: { id: code.id } })).usageCount).toBe(
      2,
    );
  });

  it("orders with the same products in another sequence do not block each other", async () => {
    const ids = (await Promise.all([1, 2, 3, 4, 5].map(() => product()))).map((p) => p.id);
    const { refusals } = await outcome(
      Array.from({ length: 10 }, (_, n) =>
        guestOrder({
          items: (n % 2 ? [...ids].reverse() : ids).map((productId) => ({
            productId,
            quantity: 1,
          })),
        }),
      ),
    );
    expect(refusals).toEqual([]);
  });

  it("an account made at checkout is saved in small letters and gets its verification link", async () => {
    const items = [{ productId: (await product()).id, quantity: 1 }];
    const address = `${tag}-New@Example.TEST`;
    const password = "FreshPass1!";
    await guestOrder({ items, guestEmail: address, createAccount: true, password });

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: address.toLowerCase() },
      include: { verificationTokens: true, orders: true },
    });
    expect(user.emailVerified).toBe(false);
    expect(user.verificationTokens).toHaveLength(1);
    expect(user.orders).toHaveLength(1);
    await expect(login({ email: address, password })).rejects.toThrow("Please verify your email");
    expect(user.password).toMatch(/^\$2[aby]\$12\$/);
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
    await expect(login({ email: address, password })).resolves.toHaveProperty("accessToken");

    await expect(
      guestOrder({ items, guestEmail: address.toUpperCase(), createAccount: true, password }),
    ).rejects.toThrow("Email already registered");
    expect(() => payload({ createAccount: true, password: "aaaaaaaa" })).toThrow();
  });
});
