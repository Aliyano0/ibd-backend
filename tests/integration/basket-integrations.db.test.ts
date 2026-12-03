/**
 * Spec 057 phase 3b — the rest of the places a basket is priced, against a real database: the account cart and
 * the order made from it, the wishlist, a saved checkout on resume, manual orders, and the public reads
 * (quantity tiers on the product, live spend-and-save terms).
 *
 * Every one of them uses the same pricing code as the quote (`basket.service.ts`); these tests check that they
 * agree with it and keep their own rules. Case ids: CT cart, WL wishlist, DR saved checkout, MO manual order,
 * PD public reads, X switches off. Local test database only (`describeDb`).
 */
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { beforeAll, afterAll, afterEach, jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { clearStoreSettingsCache } from "@services/store-settings.service.js";
import { hashToken } from "@utils/token-hash.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import {
  DEAL_LOCK_WAIT_MS,
  acquireDealStateLock,
  releaseDealStateLock,
} from "../helpers/shared-deal-state-lock.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("basket-integrations.db");

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { default: productRoutes } = await import("@routes/product.routes.js");
const { default: orderRoutes } = await import("@routes/order.routes.js");
const { clearPublicCacheOnWrite } = await import("@utils/public-cache.js");
const { createOrder } = await import("@services/order.service.js");
const { getCart } = await import("@services/cart.service.js");
const { getWishlist } = await import("@services/wishlist.service.js");
const { resumeDraft } = await import("@services/draft-order.service.js");
const { createManualOrder } = await import("@services/manual-order.service.js");
const { getProductById } = await import("@services/product.service.js");

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(clearPublicCacheOnWrite(API));
app.use(API, productRoutes);
app.use(API, orderRoutes);
app.use(`${API}/admin`, adminRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const DAY = 24 * 60 * 60 * 1000;
const FEATURES = ["timedSales", "quantityDeals", "spendAndSave"] as const;
const SETTING_KEYS = [
  "feature.timed_sales",
  "feature.quantity_deals",
  "feature.spend_and_save",
] as const;

describeDb("Basket pricing everywhere (spec 057 phase 3b)", () => {
  const runId = `bi${Date.now().toString(36)}`;
  const CODE = runId.toUpperCase();
  let admin: TestUser;
  let moderator: TestUser;
  let customer: TestUser;
  let categoryId = "";
  let p1 = "";
  let pens = "";
  let optioned = "";
  let optionId = "";
  let shippingId = "";
  let cartId = "";
  const original = new Map<string, string | null>();
  let counter = 0;

  const asAdmin = (req: request.Test) => req.set("Authorization", admin.bearer);
  const setSwitch = async (id: (typeof FEATURES)[number], enabled: boolean) => {
    const res = await asAdmin(request(app).patch(`${API}/admin/features/${id}`)).send({ enabled });
    expect(res.status).toBe(200);
  };
  const allOn = async () => {
    for (const id of FEATURES) await setSwitch(id, true);
  };
  const allOff = async () => {
    for (const id of FEATURES) await setSwitch(id, false);
  };

  const sale = (productIds: string[], value = 20) =>
    prisma.sale.create({
      data: {
        name: `${runId} sale ${(counter += 1)}`,
        discountType: "PERCENTAGE",
        value,
        targets: { products: productIds },
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 5 * DAY),
      },
    });
  const quantityDeal = (productIds: string[], scope = "SAME_PRODUCT") =>
    prisma.quantityDeal.create({
      data: {
        name: `${runId} qd ${(counter += 1)}`,
        scope,
        targets: { products: productIds },
        tiers: [
          { minQuantity: 3, type: "PERCENTAGE", value: 10 },
          { minQuantity: 6, type: "PERCENTAGE", value: 20 },
        ],
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 5 * DAY),
      },
    });
  const spendDeal = (minimum = 3000, value = 200) =>
    prisma.spendDeal.create({
      data: {
        name: `${runId} sd ${(counter += 1)}`,
        minimum,
        discountType: "FIXED_AMOUNT",
        value,
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 5 * DAY),
      },
    });

  const setCart = async (
    items: Array<{ productId: string; quantity: number; variantId?: string }>,
  ) => {
    await prisma.cartItem.deleteMany({ where: { cartId } });
    for (const item of items) {
      await prisma.cartItem.create({
        data: {
          cartId,
          productId: item.productId,
          quantity: item.quantity,
          variantId: item.variantId ?? null,
        },
      });
    }
  };

  const address = {
    fullName: "Basket Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "1 Basket Lane",
    city: "Lahore",
    state: "Punjab",
    postalCode: "54000",
    country: "Pakistan",
  };

  // Take turns with the other deal suites: they share the global deal switches (see the helper).
  beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS);

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${runId}-admin@example.test`);
    moderator = await createTestUser("MODERATOR", `${runId}-mod@example.test`);
    customer = await createTestUser("USER", `${runId}-user@example.test`);
    for (const key of SETTING_KEYS) {
      original.set(key, (await prisma.storeSetting.findUnique({ where: { key } }))?.value ?? null);
    }

    categoryId = (
      await prisma.category.create({ data: { name: `${runId} cat`, slug: `${runId}-cat` } })
    ).id;
    const make = async (suffix: string, price: number) => {
      const product = await prisma.product.create({
        data: {
          name: `${runId} ${suffix}`,
          slug: `${runId}-${suffix}`,
          sku: `${runId}-${suffix}-sku`,
          price,
          stockQuantity: 100,
        },
      });
      await prisma.productCategory.create({ data: { productId: product.id, categoryId } });
      return product.id;
    };
    p1 = await make("p1", 1000);
    pens = await make("pens", 1000);
    optioned = await make("optioned", 800);
    optionId = (
      await prisma.productVariant.create({
        data: {
          productId: optioned,
          sku: `${runId}-opt`,
          name: "Large",
          price: 600,
          stockQuantity: 50,
          attributes: JSON.stringify({ Size: "Large" }),
        },
      })
    ).id;
    shippingId = (
      await prisma.shippingMethod.create({
        data: {
          name: `${runId} ship`,
          code: `${runId}-ship`,
          duration: "2 days",
          baseCost: 200,
          freeShippingThreshold: 3000,
          conditionalCost: 200,
        },
      })
    ).id;
    for (const [suffix, value] of [
      ["LOW", 3],
      ["HIGH", 10],
    ] as const) {
      await prisma.promoCode.create({
        data: {
          code: `${CODE}${suffix}`,
          discountType: "PERCENTAGE",
          discountValue: value,
          startDate: new Date(Date.now() - DAY),
          endDate: new Date(Date.now() + 30 * DAY),
        },
      });
    }
    cartId = (await prisma.cart.create({ data: { userId: customer.id } })).id;
  });

  afterEach(async () => {
    // Other suites ask for "the next boundary" across the whole table, so nothing of ours stays switched on.
    const mine = { name: { startsWith: runId } };
    await prisma.sale.updateMany({ where: mine, data: { isActive: false } });
    await prisma.quantityDeal.updateMany({ where: mine, data: { isActive: false } });
    await prisma.spendDeal.updateMany({ where: mine, data: { isActive: false } });
    await prisma.promoCode.updateMany({
      where: { code: { startsWith: CODE } },
      data: { usageCount: 0 },
    });
  });

  afterAll(async () => {
    try {
      const productIds = [p1, pens, optioned];
      const items = await prisma.orderItem.findMany({
        where: { productId: { in: productIds } },
        select: { orderId: true },
      });
      const orderIds = [...new Set(items.map((i) => i.orderId))];
      if (orderIds.length > 0) {
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.draftOrder.deleteMany({ where: { guestEmail: { startsWith: runId } } });
      await prisma.emailLog.deleteMany({ where: { email: { startsWith: runId } } });
      await prisma.wishlistItem.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.cart.deleteMany({ where: { id: cartId } });
      await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.quantityDeal.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.spendDeal.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.promoCode.deleteMany({ where: { code: { startsWith: CODE } } });
      await prisma.shippingMethod.deleteMany({ where: { code: `${runId}-ship` } });
      await prisma.productVariant.deleteMany({ where: { productId: optioned } });
      await prisma.productCategory.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
      await prisma.user.deleteMany({ where: { email: { startsWith: runId } } });
      for (const key of SETTING_KEYS) {
        const value = original.get(key) ?? null;
        if (value === null) await prisma.storeSetting.deleteMany({ where: { key } });
        else await prisma.storeSetting.update({ where: { key }, data: { value } });
      }
      clearStoreSettingsCache();
    } finally {
      await DatabaseClient.disconnect();
      await releaseDealStateLock();
    }
  });

  // ───────────────────────── Account cart ─────────────────────────

  describe("CT account cart", () => {
    it("CT1 prices the cart with a quantity deal and says what the next tier would give", async () => {
      await allOn();
      await quantityDeal([p1]);
      await setCart([{ productId: p1, quantity: 2 }]);
      const two = await getCart(customer.id);
      expect(two.items[0]).toMatchObject({
        effectivePrice: 1000,
        regularPrice: 1000,
        itemTotal: 2000,
      });
      expect(two.items[0]!.nextTier).toMatchObject({
        minQuantity: 3,
        unitsToAdd: 1,
        unitPriceAtTier: 900,
      });

      await setCart([{ productId: p1, quantity: 3 }]);
      const three = await getCart(customer.id);
      expect(three.items[0]).toMatchObject({
        effectivePrice: 900,
        regularPrice: 1000,
        itemTotal: 2700,
        dealType: "QUANTITY",
      });
      expect(three.summary).toMatchObject({ subtotal: 2700, itemSavings: 300, totalItems: 3 });
    });

    it("CT2 a sale shows on the cart line with its end date", async () => {
      await allOn();
      const row = await sale([pens], 25);
      await setCart([{ productId: pens, quantity: 2 }]);
      const cart = await getCart(customer.id);
      expect(cart.items[0]).toMatchObject({
        effectivePrice: 750,
        regularPrice: 1000,
        dealType: "SALE",
        dealName: row.name,
      });
      expect(cart.items[0]!.dealEndsAt).toEqual(row.endsAt);
      expect(cart.summary.subtotal).toBe(1500);
    });

    it("CT3 the cart carries the spend-and-save progress and the saving once reached", async () => {
      await allOn();
      await spendDeal(3000, 200);
      await setCart([{ productId: pens, quantity: 2 }]);
      const short = await getCart(customer.id);
      expect(short.summary.spend.applied).toBeNull();
      expect(short.summary.spend.hint).toMatchObject({ remaining: 1000, savingAtMinimum: 200 });
      await setCart([{ productId: pens, quantity: 3 }]);
      const reached = await getCart(customer.id);
      expect(reached.summary.spend.applied).toMatchObject({ saving: 200 });
      expect(reached.summary.subtotal).toBe(3000);
    });

    it("CT4 a cart with an option and a quantity deal prices the option's own price", async () => {
      await allOn();
      await quantityDeal([optioned]);
      await setCart([{ productId: optioned, variantId: optionId, quantity: 3 }]);
      const cart = await getCart(customer.id);
      expect(cart.items[0]).toMatchObject({
        regularPrice: 600,
        effectivePrice: 540,
        itemTotal: 1620,
      });
    });

    it("CT5 the order made from the cart charges what the cart showed", async () => {
      await allOn();
      await quantityDeal([p1]);
      await spendDeal(3000, 200);
      await setCart([
        { productId: p1, quantity: 3 },
        { productId: pens, quantity: 1 },
      ]);
      const cart = await getCart(customer.id);
      // p1: 3 × 900 = 2,700; pens: 1,000 full price; spend and save needs 3,000 of full price → not reached.
      expect(cart.summary.subtotal).toBe(3700);
      expect(cart.summary.spend.applied).toBeNull();
      const order = (await createOrder(
        {
          shippingAddress: { ...address },
          billingAddress: { ...address },
          paymentMethod: "COD",
          sameAsShipping: true,
          createAccount: false,
          shippingMethodId: shippingId,
          expectedTotal: cart.summary.subtotal,
        } as never,
        customer.id,
      )) as unknown as { id: string };
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true },
      });
      expect(Number(row.subtotal)).toBe(cart.summary.subtotal);
      expect(row.items.find((i) => i.productId === p1)).toMatchObject({ dealType: "QUANTITY" });
      expect(Number(row.autoDiscountAmount)).toBe(300);
    });
  });

  // ───────────────────────── Wishlist ─────────────────────────

  describe("WL wishlist", () => {
    it("WL1 shows the live sale price and its end date; not the quantity deal (it needs a cart)", async () => {
      await allOn();
      const row = await sale([p1], 20);
      await quantityDeal([p1]);
      await prisma.wishlistItem.create({ data: { userId: customer.id, productId: p1 } });
      const list = await getWishlist(customer.id);
      const item = list.find((entry) => entry.productId === p1)!;
      expect(item).toMatchObject({
        price: 1000,
        regularPrice: 1000,
        salePrice: 800,
        dealName: row.name,
      });
      expect(item.saleEndsAt).toEqual(row.endsAt);
    });

    it("WL2 shows no sale price while nothing is on sale", async () => {
      await allOff();
      const list = await getWishlist(customer.id);
      const item = list.find((entry) => entry.productId === p1)!;
      expect(item).toMatchObject({ price: 1000, regularPrice: 1000, salePrice: null });
    });
  });

  // ───────────────────────── Saved checkout ─────────────────────────

  describe("DR saved checkout (resume)", () => {
    const save = async (
      items: Array<{ productId: string; quantity: number; variantId?: string }>,
      promoCode?: string,
    ) => {
      const token = `${runId}-token-${(counter += 1)}`;
      await prisma.draftOrder.create({
        data: {
          guestEmail: `${runId}-draft${counter}@example.test`,
          shippingAddress: address,
          billingAddress: address,
          items,
          paymentMethod: "COD",
          subtotal: 1,
          total: 1,
          promoCodeId: promoCode ?? null,
          shippingMethodId: shippingId,
          resumeTokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + DAY),
        },
      });
      return token;
    };

    it("DR1 reprices with today's deals, never the saved totals", async () => {
      await allOn();
      await quantityDeal([p1]);
      const result = await resumeDraft(await save([{ productId: p1, quantity: 3 }]));
      expect(result.revalidated.items[0]).toMatchObject({
        unitPrice: 900,
        lineTotal: 2700,
        regularUnitPrice: 1000,
        dealType: "QUANTITY",
      });
      expect(result.revalidated.subtotal).toBe(2700);
      // 2,700 is below the Rs. 3,000 free-delivery line, so delivery is charged.
      expect(result.revalidated).toMatchObject({ shippingCost: 200, total: 2900 });
    });

    it("DR2 applies spend and save and keeps the delivery rule on goods before it", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const result = await resumeDraft(await save([{ productId: pens, quantity: 3 }]));
      expect(result.revalidated).toMatchObject({
        subtotal: 3000,
        discountAmount: 200,
        shippingCost: 0,
        total: 2800,
      });
      expect(result.revalidated.spendDealName).not.toBeNull();
    });

    it("DR3 tells the shopper when their saved code lost to spend and save, and when it no longer applies", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const beaten = await resumeDraft(
        await save([{ productId: pens, quantity: 4 }], `${CODE}LOW`),
      );
      expect(beaten.revalidated.discountAmount).toBe(200);
      expect(
        beaten.changes.some((c) => c.type === "promo" && /not used/.test(c.message ?? "")),
      ).toBe(true);

      await sale([p1], 20);
      const onSale = await resumeDraft(await save([{ productId: p1, quantity: 2 }], `${CODE}LOW`));
      expect(onSale.revalidated.discountAmount).toBe(0);
      expect(
        onSale.changes.some((c) => c.type === "promo" && /sale items/.test(c.message ?? "")),
      ).toBe(true);
    });

    it("DR4 a code that wins is kept and the saved lines that are gone are still reported", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const result = await resumeDraft(
        await save(
          [
            { productId: pens, quantity: 4 },
            { productId: "no-such-product", quantity: 1 },
          ],
          `${CODE}HIGH`,
        ),
      );
      expect(result.revalidated.discountAmount).toBe(400);
      expect(result.revalidated.spendDealName).toBeNull();
      expect(result.changes.some((c) => c.type === "unavailable")).toBe(true);
      expect(result.revalidated.items).toHaveLength(1);
    });
  });

  // ───────────────────────── Manual orders ─────────────────────────

  describe("MO manual orders", () => {
    const manual = (
      staff: TestUser,
      items: Array<{ productId: string; quantity: number; variantId?: string; unitPrice?: number }>,
      extra: Record<string, unknown> = {},
    ) =>
      createManualOrder(
        {
          fullName: "Counter Customer",
          phoneNumber: "+923005556667",
          addressLine1: "Shop 1",
          city: "Lahore",
          state: "Punjab",
          items,
          shippingMethodId: shippingId,
          paymentMethod: "COD",
          paymentReceived: false,
          channel: "PHONE",
          expectedTotal: 0,
          ...extra,
        } as never,
        staff.id,
      ).catch((error: unknown) => error as Error);
    /** Place with the right expected total: the 409 carries it, so read it from there, then place for real. */
    const place = async (
      staff: TestUser,
      items: Array<{ productId: string; quantity: number; variantId?: string; unitPrice?: number }>,
      extra: Record<string, unknown> = {},
    ) => {
      const probe = await manual(staff, items, { expectedTotal: 999999, ...extra });
      const match = /Recalculated total: ([0-9]+(?:\.[0-9]+)?)/.exec(
        (probe as Error).message ?? "",
      );
      const total = Number(match?.[1]);
      // A NaN here would make the order's own total check pass silently, so insist on a real number.
      expect(Number.isFinite(total)).toBe(true);
      const result = await manual(staff, items, { expectedTotal: total, ...extra });
      if (result instanceof Error) throw result;
      return { order: result as unknown as { id: string }, total };
    };
    const row = (id: string) =>
      prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });

    it("MO1 prefills the live item deals on lines staff did not price by hand", async () => {
      await allOn();
      const deal = await quantityDeal([p1]);
      const { order } = await place(moderator, [{ productId: p1, quantity: 3 }]);
      const saved = await row(order.id);
      expect(saved.items[0]).toMatchObject({ dealType: "QUANTITY", dealName: deal.name });
      expect(Number(saved.items[0]!.unitPrice)).toBe(900);
      expect(Number(saved.items[0]!.regularUnitPrice)).toBe(1000);
      expect(Number(saved.autoDiscountAmount)).toBe(300);
      expect(saved.items[0]!.listUnitPrice).toBeNull();
    });

    it("MO2 spend and save applies by itself, even for a moderator, and is named in the reason", async () => {
      await allOn();
      const deal = await spendDeal(3000, 200);
      const { order, total } = await place(moderator, [{ productId: pens, quantity: 4 }]);
      const saved = await row(order.id);
      expect(Number(saved.discountAmount)).toBe(200);
      expect(saved.spendDealName).toBe(deal.name);
      expect(saved.discountReason).toBe(`Spend and save: ${deal.name}`);
      expect(Number(saved.total)).toBe(total);
      expect(total).toBe(3800);
    });

    it("MO3 a bigger manual discount from an admin wins; spend and save is then not applied", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const { order } = await place(admin, [{ productId: pens, quantity: 4 }], {
        discountAmount: 500,
        discountReason: "Regular customer",
      });
      const saved = await row(order.id);
      expect(Number(saved.discountAmount)).toBe(500);
      expect(saved.spendDealName).toBeNull();
      expect(saved.discountReason).toBe("Regular customer");
    });

    it("MO4 a smaller manual discount loses to spend and save, and a tie goes to spend and save", async () => {
      await allOn();
      const deal = await spendDeal(3000, 200);
      const smaller = await place(admin, [{ productId: pens, quantity: 4 }], {
        discountAmount: 50,
        discountReason: "Rounding",
      });
      expect(Number((await row(smaller.order.id)).discountAmount)).toBe(200);
      const tie = await place(admin, [{ productId: pens, quantity: 4 }], {
        discountAmount: 200,
        discountReason: "Same",
      });
      const saved = await row(tie.order.id);
      expect(saved.spendDealName).toBe(deal.name);
      expect(saved.discountReason).toBe(`Spend and save: ${deal.name}`);
    });

    it("MO5 a line the admin priced by hand keeps that price and takes no part in the deals", async () => {
      await allOn();
      await quantityDeal([p1]);
      await spendDeal(1000, 100);
      const { order } = await place(admin, [
        { productId: p1, quantity: 3, unitPrice: 950 },
        { productId: pens, quantity: 1 },
      ]);
      const saved = await row(order.id);
      const hand = saved.items.find((i) => i.productId === p1)!;
      expect(Number(hand.unitPrice)).toBe(950);
      expect(Number(hand.totalPrice)).toBe(2850);
      expect(hand.dealType).toBeNull();
      // `listUnitPrice` is staff-only: what the system would have charged this line before the override.
      expect(Number(hand.listUnitPrice)).toBe(1000);
      // Spend and save counts only the pens line (1,000 ≥ 1,000).
      expect(Number(saved.discountAmount)).toBe(100);
    });

    it("MO6 the staff quote gives the total the manual order charges", async () => {
      await allOn();
      await quantityDeal([p1]);
      await spendDeal(3000, 200);
      const items = [
        { productId: p1, quantity: 6 },
        { productId: pens, quantity: 3 },
      ];
      const quote = await request(app)
        .post(`${API}/admin/orders/quote`)
        .set("Authorization", admin.bearer)
        .send({ items, shippingMethodId: shippingId });
      expect(quote.status).toBe(200);
      const total = quote.body.data.quote.totals.total as number;
      const created = await manual(admin, items, { expectedTotal: total });
      expect(created instanceof Error).toBe(false);
      expect(Number((await row((created as unknown as { id: string }).id)).total)).toBe(total);
    });

    it("MO7 with every switch off a manual order is priced from the catalogue as before", async () => {
      await allOff();
      await quantityDeal([p1]);
      await spendDeal(1000, 500);
      const { order } = await place(moderator, [
        { productId: p1, quantity: 6 },
        { productId: pens, quantity: 2 },
      ]);
      const saved = await row(order.id);
      expect(Number(saved.subtotal)).toBe(8000);
      expect(Number(saved.discountAmount)).toBe(0);
      expect(saved.spendDealName).toBeNull();
      expect(saved.items.every((i) => i.dealType === null)).toBe(true);
    });
  });

  // ───────────────────────── Public reads ─────────────────────────

  describe("PD public reads", () => {
    it("PD1 the product page carries its live quantity tiers with prices, and option prices", async () => {
      await allOn();
      const deal = await quantityDeal([optioned]);
      const product = (await getProductById(optioned)) as unknown as {
        quantityDeals: Array<{
          id: string;
          name: string;
          scope: string;
          tiers: Array<{
            minQuantity: number;
            unitPrice: number;
            variantUnitPrices: Record<string, number>;
          }>;
        }>;
      };
      expect(product.quantityDeals).toHaveLength(1);
      expect(product.quantityDeals[0]).toMatchObject({
        id: deal.id,
        name: deal.name,
        scope: "SAME_PRODUCT",
      });
      const tiers = product.quantityDeals[0]!.tiers;
      expect(tiers.map((t) => [t.minQuantity, t.unitPrice])).toEqual([
        [3, 720],
        [6, 640],
      ]);
      expect(tiers[0]!.variantUnitPrices[optionId]).toBe(540);
      expect(tiers[1]!.variantUnitPrices[optionId]).toBe(480);
    });

    it("PD2 the tiers are empty while the switch is off, the deal is off, or it targets another product", async () => {
      await allOn();
      const deal = await quantityDeal([p1]);
      const other = (await getProductById(pens)) as unknown as { quantityDeals: unknown[] };
      expect(other.quantityDeals).toEqual([]);
      await prisma.quantityDeal.update({ where: { id: deal.id }, data: { isActive: false } });
      expect(
        ((await getProductById(p1)) as unknown as { quantityDeals: unknown[] }).quantityDeals,
      ).toEqual([]);
      await prisma.quantityDeal.update({ where: { id: deal.id }, data: { isActive: true } });
      await setSwitch("quantityDeals", false);
      expect(
        ((await getProductById(p1)) as unknown as { quantityDeals: unknown[] }).quantityDeals,
      ).toEqual([]);
    });

    it("PD3 the public spend-and-save terms list live deals, smallest minimum first, and nothing when off", async () => {
      await allOn();
      const big = await spendDeal(5000, 700);
      const small = await spendDeal(2000, 150);
      const res = await request(app).get(`${API}/spend-deals`);
      expect(res.status).toBe(200);
      const ours = (res.body.data.spendDeals as Array<{ id: string }>).filter(
        (d) => d.id === big.id || d.id === small.id,
      );
      expect(ours.map((d) => d.id)).toEqual([small.id, big.id]);
      expect(ours[0]).toMatchObject({
        minimum: 2000,
        discountType: "FIXED_AMOUNT",
        value: 150,
        maximum: null,
      });
      expect(Object.keys(ours[0]!).sort()).toEqual(
        ["discountType", "endsAt", "id", "maximum", "minimum", "name", "value"].sort(),
      );

      await setSwitch("spendAndSave", false);
      const off = await request(app).get(`${API}/spend-deals`);
      expect(off.body.data.spendDeals).toEqual([]);
    });

    it("PD4 a switched-off or ended deal disappears from the public terms", async () => {
      await allOn();
      const deal = await spendDeal(2500, 100);
      const live = await request(app).get(`${API}/spend-deals`);
      expect(
        (live.body.data.spendDeals as Array<{ id: string }>).some((d) => d.id === deal.id),
      ).toBe(true);
      await asAdmin(request(app).patch(`${API}/admin/spend-deals/${deal.id}/switch`)).send({
        isActive: false,
      });
      const after = await request(app).get(`${API}/spend-deals`);
      expect(
        (after.body.data.spendDeals as Array<{ id: string }>).some((d) => d.id === deal.id),
      ).toBe(false);
    });
  });

  describe("X everything switched off", () => {
    it("X1 the cart and a saved checkout are plain with every switch off", async () => {
      await allOff();
      await sale([p1]);
      await quantityDeal([p1]);
      await spendDeal(1000, 500);
      await setCart([{ productId: p1, quantity: 6 }]);
      const cart = await getCart(customer.id);
      expect(cart.items[0]).toMatchObject({
        effectivePrice: 1000,
        regularPrice: 1000,
        dealType: null,
      });
      expect(cart.summary).toMatchObject({ subtotal: 6000, itemSavings: 0 });
      expect(cart.summary.spend).toEqual({ applied: null, hint: null });
    });
  });
});
