/**
 * Spec 051 §7.6. A product with active variants (sizes, colours) is sold by variant:
 *   - carts and orders need one of **that product's** variants;
 *   - answers tell the storefront which products need a choice, and the lowest price among the choices.
 * `hasVariants` is not trusted anywhere: it can be stale in both directions.
 */
import crypto from "node:crypto";
import { jest } from "@jest/globals";
import { describeDb } from "../helpers/db-availability.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import request from "supertest";
import { createApp } from "../../src/app.ts";
import DatabaseClient, { prisma } from "../../src/config/database.ts";
import { createOrder } from "../../src/services/order.service.ts";
import { resumeDraft } from "../../src/services/draft-order.service.ts";
import type { CreateOrderData } from "../../src/validators/order.validator.ts";

jest.setTimeout(60_000);

describeDb("Variant selection", () => {
  const app = createApp();
  const api = "/api/v1";
  const runId = `vsel${Date.now().toString(36)}`;
  const emailPrefix = `${runId}-`;
  const address = {
    fullName: "Variant Test Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "7 Variant Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };

  let buyer: TestUser;
  let categoryId: string;
  /** `board`: two active variants and a cheaper inactive one. `flagOnly`: `hasVariants` but nothing to choose. */
  const ids: Record<string, string> = {};
  const variantIds: Record<string, string> = {};
  let orders = 0;

  const makeProduct = async (key: string, price: number, extra: Record<string, unknown> = {}) => {
    const product = await prisma.product.create({
      data: {
        name: `Variant rule ${key} ${runId}`,
        slug: `${runId}-${key.toLowerCase()}`,
        sku: `${runId}-${key}`,
        price,
        stockQuantity: 10,
        isFeatured: true,
        isNewArrival: true,
        locallyManufactured: true,
        categories: { create: [{ categoryId }] },
        ...extra,
      },
    });
    ids[key] = product.id;
  };

  const makeVariant = async (key: string, product: string, price: number, isActive = true) => {
    const variant = await prisma.productVariant.create({
      data: {
        productId: ids[product] as string,
        name: key,
        sku: `${runId}-v-${key}`,
        price,
        stockQuantity: 10,
        attributes: JSON.stringify({ size: key }),
        isActive,
      },
    });
    variantIds[key] = variant.id;
  };

  const guestOrder = (
    items: Array<{ productId: string; variantId?: string; quantity: number }>,
  ) => {
    orders += 1;
    return createOrder({
      shippingAddress: address,
      paymentMethod: "COD",
      sameAsShipping: true,
      createAccount: false,
      guestEmail: `${emailPrefix}${orders}@example.test`,
      guestPhone: address.phoneNumber,
      guestFullName: address.fullName,
      items,
    } as CreateOrderData);
  };

  const orderCount = () =>
    prisma.order.count({ where: { guestEmail: { startsWith: emailPrefix } } });
  const stockOf = async (product: string) =>
    (await prisma.product.findUniqueOrThrow({ where: { id: ids[product] as string } }))
      .stockQuantity;
  const variantStockOf = async (variant: string) =>
    (
      await prisma.productVariant.findUniqueOrThrow({
        where: { id: variantIds[variant] as string },
      })
    ).stockQuantity;

  beforeAll(async () => {
    await DatabaseClient.connect();
    buyer = await createTestUser("USER", `${runId}@example.test`);
    categoryId = (
      await prisma.category.create({ data: { name: `Cat ${runId}`, slug: `${runId}-cat` } })
    ).id;

    // `hasVariants` is left false on purpose: the variants decide, not the flag.
    await makeProduct("board", 8000);
    await makeVariant("small", "board", 2500);
    await makeVariant("large", "board", 8000);
    await makeVariant("retired", "board", 100, false);
    await makeProduct("tape", 520);
    await makeVariant("red", "tape", 520);
    await makeVariant("blue", "tape", 520);
    await makeProduct("plain", 300);
    await makeProduct("flagOnly", 1200, { hasVariants: true });
    await makeVariant("gone", "flagOnly", 900, false);
  });

  afterAll(async () => {
    try {
      const mine = await prisma.order.findMany({
        where: {
          OR: [
            { guestEmail: { startsWith: emailPrefix } },
            ...(buyer ? [{ userId: buyer.id }] : []),
          ],
        },
        select: { id: true },
      });
      const orderIds = mine.map((order) => order.id);
      await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.draftOrder.deleteMany({ where: { guestEmail: { startsWith: emailPrefix } } });
      await prisma.cart.deleteMany({ where: { userId: buyer?.id ?? "none" } });
      await prisma.wishlistItem.deleteMany({ where: { userId: buyer?.id ?? "none" } });
      await prisma.product.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
      await prisma.user.deleteMany({ where: { id: buyer?.id ?? "none" } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  describe("guest orders", () => {
    it("refuses another product's variant, so one product cannot be bought at another's price", async () => {
      const before = [await orderCount(), await stockOf("board"), await variantStockOf("red")];

      await expect(
        guestOrder([{ productId: ids.board!, variantId: variantIds.red!, quantity: 1 }]),
      ).rejects.toMatchObject({ statusCode: 400 });

      expect([await orderCount(), await stockOf("board"), await variantStockOf("red")]).toEqual(
        before,
      );
    });

    it("refuses a product with variants when none is chosen, and names it", async () => {
      const before = [await orderCount(), await stockOf("board")];

      await expect(guestOrder([{ productId: ids.board!, quantity: 1 }])).rejects.toMatchObject({
        statusCode: 400,
        code: "VARIANT_REQUIRED",
        message: expect.stringContaining(`Variant rule board ${runId}`),
        details: { productId: ids.board },
      });

      expect([await orderCount(), await stockOf("board")]).toEqual(before);
    });

    it("refuses the whole order when only one line is missing its choice", async () => {
      const before = [await orderCount(), await stockOf("plain")];
      await expect(
        guestOrder([
          { productId: ids.plain!, quantity: 1 },
          { productId: ids.board!, quantity: 1 },
        ]),
      ).rejects.toMatchObject({ code: "VARIANT_REQUIRED" });
      expect([await orderCount(), await stockOf("plain")]).toEqual(before);
    });

    it("refuses an inactive variant", async () => {
      await expect(
        guestOrder([{ productId: ids.board!, variantId: variantIds.retired!, quantity: 1 }]),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("charges the chosen variant's price and takes its stock", async () => {
      const before = await variantStockOf("small");
      await guestOrder([{ productId: ids.board!, variantId: variantIds.small!, quantity: 2 }]);

      const line = await prisma.orderItem.findFirstOrThrow({
        where: { productId: ids.board!, order: { guestEmail: { startsWith: emailPrefix } } },
      });
      expect([Number(line.unitPrice), line.variantId]).toEqual([2500, variantIds.small]);
      expect(await variantStockOf("small")).toBe(before - 2);
    });

    it.each(["plain", "flagOnly"])("accepts %s, which has nothing to choose", async (key) => {
      const before = await stockOf(key);
      await guestOrder([{ productId: ids[key]!, quantity: 1 }]);
      expect(await stockOf(key)).toBe(before - 1);
    });
  });

  describe("signed-in carts and orders", () => {
    const add = (body: Record<string, unknown>) =>
      request(app).post(`${api}/cart/items`).set("Authorization", buyer.bearer).send(body);
    const cart = async () =>
      (await request(app).get(`${api}/cart`).set("Authorization", buyer.bearer).expect(200)).body
        .data;
    const emptyCart = () => prisma.cartItem.deleteMany({ where: { cart: { userId: buyer.id } } });
    /** A cart line as it could have been saved before this rule existed. */
    const oldLine = async (productId: string, variantId: string | null) => {
      const saved = await prisma.cart.upsert({
        where: { userId: buyer.id },
        update: {},
        create: { userId: buyer.id },
      });
      await prisma.cartItem.create({
        data: { cartId: saved.id, productId, variantId, quantity: 1 },
      });
    };
    const signedInOrder = () =>
      createOrder(
        {
          shippingAddress: address,
          paymentMethod: "COD",
          sameAsShipping: true,
          createAccount: false,
        } as CreateOrderData,
        buyer.id,
      );

    beforeEach(emptyCart);

    it("will not add a product with variants without a choice", async () => {
      const response = await add({ productId: ids.board, quantity: 1 }).expect(400);
      expect(response.body.error.code).toBe("VARIANT_REQUIRED");
      expect(response.body.message).toContain(`Variant rule board ${runId}`);
      expect((await cart()).items).toEqual([]);
    });

    it("adds a chosen variant, and refuses another product's", async () => {
      await add({ productId: ids.board, variantId: variantIds.small, quantity: 1 }).expect(200);
      await add({ productId: ids.board, variantId: variantIds.red, quantity: 1 }).expect(404);
      expect((await cart()).items).toHaveLength(1);
    });

    it("adds products with nothing to choose", async () => {
      await add({ productId: ids.plain, quantity: 1 }).expect(200);
      await add({ productId: ids.flagOnly, quantity: 1 }).expect(200);
    });

    it.each([
      ["no variant", null, "VARIANT_REQUIRED"],
      ["another product's variant", "red", "INVALID_INPUT"],
    ])("will not order a saved line with %s", async (_label, variant, code) => {
      await oldLine(ids.board!, variant ? variantIds[variant]! : null);
      const before = await stockOf("board");
      await expect(signedInOrder()).rejects.toMatchObject({ statusCode: 400, code });
      expect(await stockOf("board")).toBe(before);
    });
  });

  describe("resuming a saved checkout", () => {
    it("drops lines that need a choice, going by the variants and not the flag", async () => {
      const token = crypto.randomBytes(32).toString("hex");
      await prisma.draftOrder.create({
        data: {
          guestEmail: `${emailPrefix}draft@example.test`,
          resumeTokenHash: crypto.createHash("sha256").update(token).digest("hex"),
          expiresAt: new Date(Date.now() + 3_600_000),
          shippingAddress: address,
          billingAddress: address,
          items: [
            { productId: ids.board, quantity: 1 },
            { productId: ids.flagOnly, quantity: 1 },
            { productId: ids.tape, variantId: variantIds.blue, quantity: 1 },
          ],
          paymentMethod: "COD",
          subtotal: 1,
          shippingCost: 0,
          discountAmount: 0,
          total: 1,
        },
      });

      const resumed = await resumeDraft(token);
      expect(resumed.revalidated.items.map((item) => item.productId).sort()).toEqual(
        [ids.flagOnly, ids.tape].sort(),
      );
    });

    // Spec 058: the address snapshot has no email, and the order cannot be placed without one.
    it("gives back the shopper's email: a guest's own, an account's current one", async () => {
      const save = async (identity: { guestEmail?: string; userId?: string }) => {
        const token = crypto.randomBytes(32).toString("hex");
        await prisma.draftOrder.create({
          data: {
            ...identity,
            resumeTokenHash: crypto.createHash("sha256").update(token).digest("hex"),
            expiresAt: new Date(Date.now() + 3_600_000),
            shippingAddress: address,
            billingAddress: address,
            items: [{ productId: ids.flagOnly, quantity: 1 }],
            paymentMethod: "COD",
            subtotal: 1,
            shippingCost: 0,
            discountAmount: 0,
            total: 1,
          },
        });
        return (await resumeDraft(token)).draftOrder.email;
      };
      const guest = `${emailPrefix}saved@example.test`;
      const account = await prisma.user.findUniqueOrThrow({
        where: { id: buyer.id },
        select: { email: true },
      });

      expect(await save({ guestEmail: guest })).toBe(guest);
      expect(await save({ userId: buyer.id })).toBe(account.email);
    });
  });

  describe("what the storefront is told", () => {
    const get = async (url: string) =>
      (await request(app).get(`${api}${url}`).expect(200)).body.data;
    const expected = () => ({
      board: { fromPrice: 2500, priceVaries: true },
      tape: { fromPrice: 520, priceVaries: false },
      plain: null,
      flagOnly: null,
    });
    const optionsIn = (products: Array<{ id: string; variantOptions: unknown }>) =>
      Object.fromEntries(
        Object.keys(expected()).flatMap((key) => {
          const found = products.find((product) => product.id === ids[key]);
          return found ? [[key, found.variantOptions]] : [];
        }),
      );

    it("product list", async () => {
      const { products } = await get(`/products?limit=100&categoryIds=${categoryId}`);
      expect(optionsIn(products)).toEqual(expected());
      for (const product of products) expect(product).not.toHaveProperty("variants");
    });

    it.each(["/products/featured", "/products/new-arrivals", "/products/locally-manufactured"])(
      "%s",
      async (url) => {
        const data = await get(`${url}?limit=100`);
        const products = Array.isArray(data) ? data : data.products;
        expect(optionsIn(products)).toEqual(expected());
        for (const product of products) expect(product).not.toHaveProperty("variants");
      },
    );

    it("category products", async () => {
      const data = await get(`/categories/${categoryId}/products?limit=100`);
      expect(optionsIn(data.products)).toEqual(expected());
      for (const product of data.products) expect(product).not.toHaveProperty("variants");
    });

    it("product page and by ID", async () => {
      for (const key of ["board", "plain", "flagOnly"] as const) {
        const page = await get(`/products/slug/${runId}-${key.toLowerCase()}`);
        const byId = await get(`/products/${ids[key]}`);
        expect([page.variantOptions, byId.variantOptions]).toEqual([
          expected()[key],
          expected()[key],
        ]);
      }
    });

    it("wishlist goes by the variants, not the flag, and carries the price summary", async () => {
      await prisma.wishlistItem.createMany({
        data: [ids.board!, ids.flagOnly!].map((productId) => ({ userId: buyer.id, productId })),
      });
      const items = (await getWishlist()) as Array<{
        productId: string;
        hasVariants: boolean;
        variantOptions: unknown;
      }>;
      expect(
        Object.fromEntries(
          items.map((item) => [item.productId, [item.hasVariants, item.variantOptions]]),
        ),
      ).toEqual({
        [ids.board!]: [true, expected().board],
        [ids.flagOnly!]: [false, null],
      });
    });

    const getWishlist = async () => {
      const response = await request(app)
        .get(`${api}/users/me/wishlist`)
        .set("Authorization", buyer.bearer)
        .expect(200);
      const data = response.body.data;
      return Array.isArray(data) ? data : data.items;
    };
  });
});
