/** Spec 071 §4: a customer's very first cart, asked for by several requests at once */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from "@jest/globals";
import crypto from "crypto";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import { addToCart, getCart, getOrCreateCart } from "@services/cart.service.js";

jest.setTimeout(30_000);
const SUITE = "cart-first-use.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const tag = `071-cart-${crypto.randomBytes(5).toString("hex")}`;
  let userId: string;
  let productIds: string[];

  beforeAll(async () => {
    await DatabaseClient.connect();
    userId = (
      await prisma.user.create({ data: { email: `${tag}@example.test`, fullName: "First Cart" } })
    ).id;
    const products = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        prisma.product.create({
          data: {
            name: `${tag} ${n}`,
            slug: `${tag}-${n}`,
            sku: `${tag}-${n}`,
            price: 100,
            stockQuantity: 9,
          },
        }),
      ),
    );
    productIds = products.map((product) => product.id);
  });
  beforeEach(() => prisma.cart.deleteMany({ where: { userId } }));
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await DatabaseClient.disconnect();
  });

  it("gives every request the same new cart", async () => {
    const carts = await Promise.all(Array.from({ length: 8 }, () => getOrCreateCart(userId)));
    expect(new Set(carts.map((cart) => cart.id)).size).toBe(1);
    expect(carts[0].items).toEqual([]);
    expect(await prisma.cart.count({ where: { userId } })).toBe(1);
  });

  it("keeps every item when the first ones arrive together", async () => {
    await Promise.all([
      getCart(userId),
      ...productIds.map((productId) => addToCart(userId, { productId, quantity: 2 })),
    ]);
    const { items } = await getCart(userId);
    expect(items.map((item) => item.product.id).sort()).toEqual([...productIds].sort());
    expect(items.every((item) => item.quantity === 2)).toBe(true);
  });
});
