/**
 * Spec 057 phase 4b — kits in baskets and orders, against a real database: the quote, the account cart, web orders
 * (guest and cart), saved checkouts and the abandoned-checkout email, staff manual orders, stock and restock.
 *
 * Case ids: QK quote, OK web order, CK account cart, DK saved checkout, MK manual order, SK stock.
 * Local test database only (`describeDb`).
 */
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { beforeAll, afterAll, afterEach, jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { clearStoreSettingsCache } from "@services/store-settings.service.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import {
  DEAL_LOCK_WAIT_MS,
  acquireDealStateLock,
  releaseDealStateLock,
} from "../helpers/shared-deal-state-lock.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("kits-orders.db");

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { default: productRoutes } = await import("@routes/product.routes.js");
const { default: orderRoutes } = await import("@routes/order.routes.js");
const { default: cartRoutes } = await import("@routes/cart.routes.js");
const { clearPublicCacheOnWrite } = await import("@utils/public-cache.js");
const { createOrder, cancelOrder } = await import("@services/order.service.js");
const { createOrUpdateDraft, resumeDraft, savedCheckoutEmail } =
  await import("@services/draft-order.service.js");
const { createManualOrder } = await import("@services/manual-order.service.js");
const { createDraftOrderSchema } = await import("@validators/payment.validator.js");

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(clearPublicCacheOnWrite(API));
app.use(API, productRoutes);
app.use(API, orderRoutes);
app.use(API, cartRoutes);
app.use(`${API}/admin`, adminRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const DAY = 24 * 60 * 60 * 1000;
const SETTING_KEYS = [
  "feature.kits",
  "feature.timed_sales",
  "feature.quantity_deals",
  "feature.spend_and_save",
] as const;

describeDb("Kits in baskets and orders (spec 057 phase 4b)", () => {
  const runId = `ko${Date.now().toString(36)}`;
  const CODE = runId.toUpperCase();
  let admin: TestUser;
  let moderator: TestUser;
  let customer: TestUser;
  let other: TestUser;
  let categoryId = "";
  let plain = ""; // Rs. 500
  let optioned = ""; // S Rs. 300, L Rs. 400
  let optS = "";
  let optL = "";
  let full = ""; // Rs. 1,000, plenty of stock
  let shippingId = "";
  let kitA = ""; // plain × 2 + optioned (shopper chooses) × 1, Rs. 1,200
  let kitAChoicePart = "";
  let kitB = ""; // plain × 1 + full × 1, Rs. 1,300 (no choices)
  let cartId = "";
  let otherCartId = "";
  const original = new Map<string, string | null>();
  let counter = 0;

  const asAdmin = (req: request.Test) => req.set("Authorization", admin.bearer);
  const setSwitch = async (id: string, enabled: boolean) => {
    const res = await asAdmin(request(app).patch(`${API}/admin/features/${id}`)).send({ enabled });
    expect(res.status).toBe(200);
  };
  const asCustomer = (req: request.Test) => req.set("Authorization", customer.bearer);
  const choiceS = () => ({ [kitAChoicePart]: optS });
  const choiceL = () => ({ [kitAChoicePart]: optL });

  const address = {
    fullName: "Kit Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "1 Kit Lane",
    city: "Lahore",
    state: "Punjab",
    postalCode: "54000",
    country: "Pakistan",
  };

  const quote = (body: Record<string, unknown>) =>
    request(app)
      .post(`${API}/orders/quote`)
      .set("X-Forwarded-For", `10.7.${(counter += 1)}.1`)
      .send({ shippingMethodId: shippingId, items: [], ...body });
  const quoteData = async (body: Record<string, unknown>) => {
    const res = await quote(body);
    expect(res.status).toBe(200);
    return res.body.data.quote;
  };

  const guestOrder = (
    kits: Array<Record<string, unknown>>,
    items: Array<{ productId: string; quantity: number; variantId?: string }> = [],
    extra: Record<string, unknown> = {},
  ) =>
    createOrder({
      shippingAddress: { ...address },
      billingAddress: { ...address },
      paymentMethod: "COD",
      sameAsShipping: true,
      createAccount: false,
      guestEmail: `${runId}-buyer${(counter += 1)}@example.test`,
      guestPhone: "+923005556667",
      guestFullName: "Kit Buyer",
      shippingMethodId: shippingId,
      items,
      kits,
      ...extra,
    } as never) as unknown as Promise<{ id: string }>;
  const orderRow = (id: string) =>
    prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
  const stock = async () => ({
    plain: (await prisma.product.findUniqueOrThrow({ where: { id: plain } })).stockQuantity,
    s: (await prisma.productVariant.findUniqueOrThrow({ where: { id: optS } })).stockQuantity,
    l: (await prisma.productVariant.findUniqueOrThrow({ where: { id: optL } })).stockQuantity,
    full: (await prisma.product.findUniqueOrThrow({ where: { id: full } })).stockQuantity,
  });
  const resetStock = async () => {
    await prisma.product.update({ where: { id: plain }, data: { stockQuantity: 20 } });
    await prisma.productVariant.update({ where: { id: optS }, data: { stockQuantity: 10 } });
    await prisma.productVariant.update({ where: { id: optL }, data: { stockQuantity: 10 } });
    await prisma.product.update({ where: { id: full }, data: { stockQuantity: 100 } });
  };
  const emptyCarts = async () => {
    for (const id of [cartId, otherCartId]) {
      await prisma.cartKit.deleteMany({ where: { cartId: id } });
      await prisma.cartItem.deleteMany({ where: { cartId: id } });
    }
  };

  beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS);

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${runId}-admin@example.test`);
    moderator = await createTestUser("MODERATOR", `${runId}-mod@example.test`);
    customer = await createTestUser("USER", `${runId}-user@example.test`);
    other = await createTestUser("USER", `${runId}-other@example.test`);
    for (const key of SETTING_KEYS) {
      original.set(key, (await prisma.storeSetting.findUnique({ where: { key } }))?.value ?? null);
    }

    categoryId = (
      await prisma.category.create({ data: { name: `${runId} cat`, slug: `${runId}-cat` } })
    ).id;
    const make = async (suffix: string, price: number, stockQuantity: number) => {
      const product = await prisma.product.create({
        data: {
          name: `${runId} ${suffix}`,
          slug: `${runId}-${suffix}`,
          sku: `${runId}-${suffix}-sku`,
          price,
          stockQuantity,
        },
      });
      await prisma.productCategory.create({ data: { productId: product.id, categoryId } });
      return product.id;
    };
    plain = await make("plain", 500, 20);
    full = await make("full", 1000, 100);
    optioned = await make("optioned", 400, 0);
    const option = async (suffix: string, price: number) =>
      (
        await prisma.productVariant.create({
          data: {
            productId: optioned,
            sku: `${runId}-${suffix}`,
            name: suffix.toUpperCase(),
            price,
            stockQuantity: 10,
            attributes: JSON.stringify({ Size: suffix.toUpperCase() }),
          },
        })
      ).id;
    optS = await option("s", 300);
    optL = await option("l", 400);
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
    await prisma.promoCode.create({
      data: {
        code: CODE,
        discountType: "PERCENTAGE",
        discountValue: 10,
        startDate: new Date(Date.now() - DAY),
        endDate: new Date(Date.now() + 30 * DAY),
      },
    });

    const kit = async (suffix: string, price: number, items: Array<Record<string, unknown>>) =>
      prisma.kit.create({
        data: {
          name: `${runId} kit ${suffix}`,
          slug: `${runId}-kit-${suffix}`,
          price,
          items: { create: items as never },
        },
        include: { items: true },
      });
    const a = await kit("a", 1200, [
      { productId: plain, quantity: 2 },
      { productId: optioned, shopperChoosesOption: true, quantity: 1 },
    ]);
    kitA = a.id;
    kitAChoicePart = a.items.find((i) => i.productId === optioned)!.id;
    const b = await kit("b", 1300, [
      { productId: plain, quantity: 1 },
      { productId: full, quantity: 1 },
    ]);
    kitB = b.id;

    cartId = (await prisma.cart.create({ data: { userId: customer.id } })).id;
    otherCartId = (await prisma.cart.create({ data: { userId: other.id } })).id;
    await setSwitch("kits", true);
  });

  afterEach(async () => {
    await prisma.kit.updateMany({
      where: { slug: { startsWith: `${runId}-kit` } },
      data: { isActive: true, archivedAt: null },
    });
    await prisma.spendDeal.updateMany({
      where: { name: { startsWith: runId } },
      data: { isActive: false },
    });
    await prisma.quantityDeal.updateMany({
      where: { name: { startsWith: runId } },
      data: { isActive: false },
    });
    await prisma.sale.updateMany({
      where: { name: { startsWith: runId } },
      data: { isActive: false },
    });
    await prisma.promoCode.updateMany({ where: { code: CODE }, data: { usageCount: 0 } });
    await setSwitch("kits", true);
    await resetStock();
    await emptyCarts();
  });

  afterAll(async () => {
    try {
      const productIds = [plain, optioned, full];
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
      await prisma.cart.deleteMany({ where: { id: { in: [cartId, otherCartId] } } });
      await prisma.kit.deleteMany({ where: { slug: { startsWith: `${runId}-kit` } } });
      await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.quantityDeal.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.spendDeal.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.promoCode.deleteMany({ where: { code: CODE } });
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

  // ───────────────────────── Quote ─────────────────────────

  describe("QK quote", () => {
    it("QK1 prices a kit at its set price × quantity, with the parts, the option chosen and the saving", async () => {
      const q = await quoteData({ kits: [{ kitId: kitA, quantity: 2, choices: choiceS() }] });
      expect(q.kits).toHaveLength(1);
      const kit = q.kits[0];
      expect(kit).toMatchObject({
        kitId: kitA,
        quantity: 2,
        kitPrice: 1200,
        lineTotal: 2400,
        regularTotal: 2600, // (2 × 500 + 300) × 2
        saving: 200,
        available: true,
        issues: [],
      });
      expect(kit.parts).toHaveLength(2);
      expect(kit.parts.find((p: { productId: string }) => p.productId === plain)).toMatchObject({
        quantity: 4,
        variantId: null,
      });
      expect(kit.parts.find((p: { productId: string }) => p.productId === optioned)).toMatchObject({
        quantity: 2,
        variantId: optS,
        variantName: "S",
      });
      expect(q.totals.subtotal).toBe(2400);
      expect(q.totals.shippingCost).toBe(200);
      expect(q.totals.total).toBe(2600);
    });

    it("QK2 the price is the same for every choice; the saving differs", async () => {
      const s = await quoteData({ kits: [{ kitId: kitA, quantity: 1, choices: choiceS() }] });
      const l = await quoteData({ kits: [{ kitId: kitA, quantity: 1, choices: choiceL() }] });
      expect(s.kits[0].lineTotal).toBe(1200);
      expect(l.kits[0].lineTotal).toBe(1200);
      expect(s.kits[0].saving).toBe(100);
      expect(l.kits[0].saving).toBe(200);
    });

    it("QK3 a missing choice is reported on the kit and left out of the totals; the quote still answers 200", async () => {
      const q = await quoteData({ kits: [{ kitId: kitA, quantity: 1 }] });
      expect(q.kits[0]).toMatchObject({ available: false, lineTotal: 0 });
      expect(q.kits[0].issues[0]).toMatchObject({
        reason: "OPTION_REQUIRED",
        partId: kitAChoicePart,
      });
      expect(q.totals.subtotal).toBe(0);
    });

    it("QK4 a choice that is another product's option is refused", async () => {
      const foreign = await prisma.productVariant.create({
        data: {
          productId: full,
          sku: `${runId}-foreign`,
          name: "F",
          price: 1,
          stockQuantity: 5,
          attributes: "{}",
        },
      });
      try {
        // `full` has an option now, so the plain kit B part would need one: use kit A with the foreign option.
        const q = await quoteData({
          kits: [{ kitId: kitA, quantity: 1, choices: { [kitAChoicePart]: foreign.id } }],
        });
        expect(q.kits[0].issues[0].reason).toBe("OPTION_UNAVAILABLE");
        expect(q.kits[0].lineTotal).toBe(0);
      } finally {
        await prisma.productVariant.delete({ where: { id: foreign.id } });
      }
    });

    it("QK5 short stock is reported but the kit is still priced, like an item", async () => {
      await prisma.productVariant.update({ where: { id: optS }, data: { stockQuantity: 1 } });
      const q = await quoteData({ kits: [{ kitId: kitA, quantity: 2, choices: choiceS() }] });
      expect(q.kits[0].available).toBe(false);
      expect(q.kits[0].issues[0].reason).toBe("OUT_OF_STOCK");
      expect(q.kits[0].lineTotal).toBe(2400);
      expect(q.kits[0].parts.find((p: { variantId: string }) => p.variantId === optS).inStock).toBe(
        false,
      );
    });

    it("QK6 a kit that is off, archived, outside its window or unknown is unavailable and unpriced", async () => {
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: false } });
      const off = await quoteData({ kits: [{ kitId: kitB, quantity: 1 }] });
      expect(off.kits[0]).toMatchObject({ available: false, lineTotal: 0, name: null });
      expect(off.kits[0].issues[0].reason).toBe("KIT_UNAVAILABLE");
      const unknown = await quoteData({ kits: [{ kitId: "no-such-kit", quantity: 1 }] });
      expect(unknown.kits[0].issues[0].reason).toBe("KIT_UNAVAILABLE");
      await setSwitch("kits", false);
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: true } });
      const switchedOff = await quoteData({ kits: [{ kitId: kitB, quantity: 1 }] });
      expect(switchedOff.kits[0].issues[0].reason).toBe("KIT_UNAVAILABLE");
      expect(switchedOff.totals.subtotal).toBe(0);
    });

    it("QK7 no sale, quantity deal or spend-and-save changes a kit's price", async () => {
      await setSwitch("timedSales", true);
      await setSwitch("quantityDeals", true);
      await setSwitch("spendAndSave", true);
      await prisma.sale.create({
        data: {
          name: `${runId} sale`,
          discountType: "PERCENTAGE",
          value: 50,
          targets: { products: [plain, full] },
          startsAt: new Date(Date.now() - DAY),
          endsAt: new Date(Date.now() + DAY),
        },
      });
      await prisma.quantityDeal.create({
        data: {
          name: `${runId} qd`,
          scope: "SAME_PRODUCT",
          targets: { products: [plain, full] },
          tiers: [{ minQuantity: 2, type: "PERCENTAGE", value: 30 }],
          startsAt: new Date(Date.now() - DAY),
          endsAt: new Date(Date.now() + DAY),
        },
      });
      await prisma.spendDeal.create({
        data: {
          name: `${runId} sd`,
          minimum: 1000,
          discountType: "FIXED_AMOUNT",
          value: 200,
          startsAt: new Date(Date.now() - DAY),
          endsAt: new Date(Date.now() + DAY),
        },
      });
      const q = await quoteData({ kits: [{ kitId: kitB, quantity: 3 }] });
      expect(q.kits[0].lineTotal).toBe(3900);
      expect(q.totals.subtotal).toBe(3900);
      expect(q.totals.discountAmount).toBe(0);
      expect(q.spend.applied).toBeNull();
      // The same product bought loose in the same cart does get its deals, and the kit's units do not count toward them.
      const mixed = await quoteData({
        kits: [{ kitId: kitB, quantity: 3 }],
        items: [{ productId: plain, quantity: 1 }],
      });
      expect(mixed.kits[0].lineTotal).toBe(3900);
      expect(mixed.lines[0]).toMatchObject({ dealType: "SALE", unitPrice: 250 });
      expect(mixed.lines[0].nextTier).toBeNull();
    });

    it("QK8 a promo code works on full-price items only: a kit alone gives it nothing to work on", async () => {
      const alone = await quoteData({ kits: [{ kitId: kitB, quantity: 1 }], promoCode: CODE });
      expect(alone.promo.status).toBe("invalid");
      expect(alone.promo.message).toContain("kits");
      const withItem = await quoteData({
        kits: [{ kitId: kitB, quantity: 1 }],
        items: [{ productId: full, quantity: 1 }],
        promoCode: CODE,
      });
      expect(withItem.promo).toMatchObject({ status: "applied", discountAmount: 100 }); // 10% of 1,000, not of 2,300
      expect(withItem.totals.subtotal).toBe(2300);
      expect(withItem.totals.discountAmount).toBe(100);
    });

    it("QK9 the free-delivery threshold counts the kit", async () => {
      const below = await quoteData({ kits: [{ kitId: kitB, quantity: 2 }] }); // 2,600
      expect(below.totals.shippingCost).toBe(200);
      const above = await quoteData({ kits: [{ kitId: kitB, quantity: 3 }] }); // 3,900
      expect(above.totals.shippingCost).toBe(0);
    });

    it("QK10 the same kit twice with different choices is two lines, each priced", async () => {
      const q = await quoteData({
        kits: [
          { kitId: kitA, quantity: 1, choices: choiceS() },
          { kitId: kitA, quantity: 2, choices: choiceL() },
        ],
      });
      expect(q.kits.map((k: { index: number }) => k.index)).toEqual([0, 1]);
      expect(q.totals.subtotal).toBe(3600);
    });

    it("QK11 rejects more than 10 per line, a non-whole quantity, a bad id and more than 20 lines (422)", async () => {
      expect((await quote({ kits: [{ kitId: kitB, quantity: 11 }] })).status).toBe(422);
      expect((await quote({ kits: [{ kitId: kitB, quantity: 1.5 }] })).status).toBe(422);
      expect((await quote({ kits: [{ kitId: "", quantity: 1 }] })).status).toBe(422);
      expect(
        (await quote({ kits: Array.from({ length: 21 }, () => ({ kitId: kitB, quantity: 1 })) }))
          .status,
      ).toBe(422);
      expect(
        (await quote({ kits: [{ kitId: kitB, quantity: 1, choices: { a: 5 } }] })).status,
      ).toBe(422);
    });

    it("QK12 a kit with no picture of its own shows its products' first pictures; its own pictures win (frontend spec 054 FE 5b)", async () => {
      const urls = {
        plain: "https://res.cloudinary.com/test/plain.jpg",
        full: "https://res.cloudinary.com/test/full.jpg",
      };
      await prisma.productImage.createMany({
        data: [
          { productId: plain, url: urls.plain, displayOrder: 0 },
          { productId: plain, url: "https://res.cloudinary.com/test/plain-2.jpg", displayOrder: 1 },
          { productId: full, url: urls.full, displayOrder: 0 },
        ],
      });
      try {
        let q = await quoteData({ kits: [{ kitId: kitB, quantity: 1 }] });
        expect([...q.kits[0].images].sort()).toEqual([urls.full, urls.plain].sort());

        const own = ["https://res.cloudinary.com/test/own.jpg"];
        await prisma.kit.update({ where: { id: kitB }, data: { images: own } });
        q = await quoteData({ kits: [{ kitId: kitB, quantity: 1 }] });
        expect(q.kits[0].images).toEqual(own);
      } finally {
        await prisma.kit.update({ where: { id: kitB }, data: { images: [] } });
        await prisma.productImage.deleteMany({ where: { productId: { in: [plain, full] } } });
      }
    });
  });

  // ───────────────────────── Web order ─────────────────────────

  describe("OK web order", () => {
    it("OK1 a guest kit order: one line per part sharing a group, the price split to the paisa, stock taken per part", async () => {
      const order = await guestOrder([{ kitId: kitA, quantity: 2, choices: choiceS() }]);
      const row = await orderRow(order.id);
      expect(Number(row.subtotal)).toBe(2400);
      expect(Number(row.shippingCost)).toBe(200);
      expect(Number(row.total)).toBe(2600);
      expect(Number(row.discountAmount)).toBe(0);
      expect(row.items).toHaveLength(2);
      const groups = new Set(row.items.map((i) => i.kitGroupId));
      expect(groups.size).toBe(1);
      expect([...groups][0]).toBeTruthy();
      for (const item of row.items) {
        expect(item).toMatchObject({
          kitId: kitA,
          kitName: `${runId} kit a`,
          kitQuantity: 2,
          dealType: "KIT",
        });
      }
      const plainLine = row.items.find((i) => i.productId === plain)!;
      const chosenLine = row.items.find((i) => i.productId === optioned)!;
      expect(plainLine.quantity).toBe(4);
      expect(chosenLine).toMatchObject({ quantity: 2, variantId: optS });
      // 2,400 over regular totals 2,000 and 600 → 1,846.15 and 553.85, adding up to the kit price exactly.
      expect(Number(plainLine.totalPrice)).toBe(1846.15);
      expect(Number(chosenLine.totalPrice)).toBe(553.85);
      expect(Number(plainLine.totalPrice) + Number(chosenLine.totalPrice)).toBeCloseTo(2400, 10);
      expect(Number(plainLine.regularUnitPrice)).toBe(500);
      expect(await stock()).toMatchObject({ plain: 16, s: 8, l: 10 });
    });

    it("OK2 a kit and loose items together; a promo code works on the loose full-price item only", async () => {
      const order = await guestOrder(
        [{ kitId: kitB, quantity: 1 }],
        [{ productId: full, quantity: 1 }],
        { promoCode: CODE },
      );
      const row = await orderRow(order.id);
      expect(Number(row.subtotal)).toBe(2300);
      expect(Number(row.discountAmount)).toBe(100);
      expect(row.promoCodeId).not.toBeNull();
      expect(row.items).toHaveLength(3);
      expect(row.items.filter((i) => i.kitGroupId === null)).toHaveLength(1);
      expect(await stock()).toMatchObject({ plain: 19, full: 98 });
    });

    it("OK3 the order is refused, nothing changes, when a choice is missing, the kit is off, or the stock is short", async () => {
      const before = await stock();
      const orders = await prisma.order.count({ where: { items: { some: { kitId: kitA } } } });
      await expect(guestOrder([{ kitId: kitA, quantity: 1 }])).rejects.toThrow(/Choose a size/);
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: false } });
      await expect(guestOrder([{ kitId: kitB, quantity: 1 }])).rejects.toThrow(
        /no longer available/,
      );
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: true } });
      await prisma.productVariant.update({ where: { id: optS }, data: { stockQuantity: 1 } });
      await expect(guestOrder([{ kitId: kitA, quantity: 2, choices: choiceS() }])).rejects.toThrow(
        /Insufficient stock/,
      );
      expect(await prisma.order.count({ where: { items: { some: { kitId: kitA } } } })).toBe(
        orders,
      );
      expect((await stock()).plain).toBe(before.plain);
    });

    it("OK4 a stale expectedTotal is refused with the new total; the right one is accepted", async () => {
      await expect(
        guestOrder([{ kitId: kitB, quantity: 1 }], [], { expectedTotal: 1 }),
      ).rejects.toThrow(/mismatch|total/i);
      const ok = await guestOrder([{ kitId: kitB, quantity: 1 }], [], { expectedTotal: 1500 });
      expect(Number((await orderRow(ok.id)).total)).toBe(1500);
    });

    it("OK5 cancelling the order puts every part back in stock", async () => {
      const order = await guestOrder([{ kitId: kitA, quantity: 2, choices: choiceS() }]);
      expect(await stock()).toMatchObject({ plain: 16, s: 8 });
      await cancelOrder(order.id, admin.id, { reason: "test" } as never, true);
      expect(await stock()).toMatchObject({ plain: 20, s: 10, l: 10 });
    });

    it("OK6 an order with neither items nor kits is refused", async () => {
      await expect(guestOrder([], [])).rejects.toThrow(/items are required/i);
    });
  });

  // ───────────────────────── Stock under load ─────────────────────────

  describe("SK stock", () => {
    it("SK1 two orders racing for the last kit: exactly one wins and no part goes negative", async () => {
      await prisma.product.update({ where: { id: plain }, data: { stockQuantity: 2 } });
      const results = await Promise.allSettled([
        guestOrder([{ kitId: kitB, quantity: 1 }]),
        guestOrder([{ kitId: kitB, quantity: 1 }]),
        guestOrder([{ kitId: kitB, quantity: 1 }]),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
      const after = await stock();
      expect(after.plain).toBe(0);
      expect(after.full).toBe(98);
      await prisma.product.update({ where: { id: plain }, data: { stockQuantity: 1 } });
      const race = await Promise.allSettled([
        guestOrder([{ kitId: kitB, quantity: 1 }]),
        guestOrder([{ kitId: kitB, quantity: 1 }]),
      ]);
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await stock()).plain).toBe(0);
    });

    it("SK2 a failed order does not keep any part's stock (rolled back as one)", async () => {
      // Kit B's second part is `full`; make a loose line for it fail the stock check after the plain part is taken.
      await prisma.product.update({ where: { id: full }, data: { stockQuantity: 1 } });
      await expect(
        guestOrder([{ kitId: kitB, quantity: 1 }], [{ productId: full, quantity: 1 }]),
      ).rejects.toThrow();
      expect((await stock()).plain).toBe(20);
    });
  });

  // ───────────────────────── Account cart ─────────────────────────

  describe("CK account cart", () => {
    const add = (body: Record<string, unknown>) =>
      asCustomer(request(app).post(`${API}/cart/kits`)).send(body);

    it("CK1 adds a kit with its choices; the cart shows it with parts and the totals include it", async () => {
      const res = await add({ kitId: kitA, quantity: 1, choices: choiceS() });
      expect(res.status).toBe(200);
      const cart = res.body.data;
      expect(cart.kits).toHaveLength(1);
      expect(cart.kits[0]).toMatchObject({
        kitId: kitA,
        quantity: 1,
        lineTotal: 1200,
        available: true,
        choices: choiceS(),
      });
      expect(cart.kits[0].id).toBeTruthy();
      expect(cart.summary).toMatchObject({ subtotal: 1200, kitsTotal: 1200, totalItems: 1 });
      const count = await asCustomer(request(app).get(`${API}/cart/count`));
      expect(count.body.data.count).toBe(1);
    });

    it("CK2 the same kit and choices is one line (quantity adds up); another choice is a second line", async () => {
      await add({ kitId: kitA, quantity: 1, choices: choiceS() });
      const again = await add({ kitId: kitA, quantity: 2, choices: choiceS() });
      expect(again.body.data.kits).toHaveLength(1);
      expect(again.body.data.kits[0].quantity).toBe(3);
      const other = await add({ kitId: kitA, quantity: 1, choices: choiceL() });
      expect(other.body.data.kits).toHaveLength(2);
      expect(other.body.data.summary.kitsTotal).toBe(4800);
    });

    it("CK3 a kit that needs a choice is refused without one (400)", async () => {
      const res = await add({ kitId: kitA, quantity: 1 });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain("Choose a size");
    });

    it("CK4 at most 10 on one line (400 past it, 422 for a bigger single request)", async () => {
      await add({ kitId: kitB, quantity: 10 });
      const more = await add({ kitId: kitB, quantity: 1 });
      expect(more.status).toBe(400);
      expect((await add({ kitId: kitB, quantity: 11 })).status).toBe(422);
    });

    it("CK5 stock is checked on add and on a quantity change", async () => {
      await prisma.product.update({ where: { id: plain }, data: { stockQuantity: 3 } });
      const ok = await add({ kitId: kitB, quantity: 3 });
      const lineId = ok.body.data.kits[0].id;
      expect((await add({ kitId: kitB, quantity: 1 })).status).toBe(400);
      const update = await asCustomer(request(app).put(`${API}/cart/kits/${lineId}`)).send({
        quantity: 4,
      });
      expect(update.status).toBe(400);
      const down = await asCustomer(request(app).put(`${API}/cart/kits/${lineId}`)).send({
        quantity: 2,
      });
      expect(down.status).toBe(200);
      expect(down.body.data.kits[0].quantity).toBe(2);
    });

    it("CK6 removes a kit line; another customer's line is a 404; unknown is a 404", async () => {
      const line = (await add({ kitId: kitB, quantity: 1 })).body.data.kits[0].id;
      const theirs = await request(app)
        .delete(`${API}/cart/kits/${line}`)
        .set("Authorization", other.bearer);
      expect(theirs.status).toBe(404);
      expect((await asCustomer(request(app).delete(`${API}/cart/kits/nope`))).status).toBe(404);
      const gone = await asCustomer(request(app).delete(`${API}/cart/kits/${line}`));
      expect(gone.status).toBe(200);
      expect(gone.body.data.kits).toHaveLength(0);
    });

    it("CK7 clearing the cart clears its kits; the routes need a signed-in customer", async () => {
      await add({ kitId: kitB, quantity: 1 });
      await asCustomer(request(app).delete(`${API}/cart`));
      expect(await prisma.cartKit.count({ where: { cartId } })).toBe(0);
      expect(
        (await request(app).post(`${API}/cart/kits`).send({ kitId: kitB, quantity: 1 })).status,
      ).toBe(401);
      expect((await request(app).delete(`${API}/cart/kits/x`)).status).toBe(401);
    });

    it("CK8 a kit that went off sale stays visible with its reason, is left out of the total, and can be removed", async () => {
      const added = await add({ kitId: kitB, quantity: 1 });
      const lineId = added.body.data.kits[0].id;
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: false } });
      const cart = (await asCustomer(request(app).get(`${API}/cart`))).body.data;
      expect(cart.kits[0]).toMatchObject({ available: false, lineTotal: 0 });
      expect(cart.kits[0].issues[0].reason).toBe("KIT_UNAVAILABLE");
      expect(cart.summary.subtotal).toBe(0);
      expect((await asCustomer(request(app).delete(`${API}/cart/kits/${lineId}`))).status).toBe(
        200,
      );
    });

    it("CK9 the order made from the cart takes the kits, empties them from the cart and charges what the cart showed", async () => {
      await add({ kitId: kitA, quantity: 2, choices: choiceS() });
      await prisma.cartItem.create({ data: { cartId, productId: full, quantity: 1 } });
      const cart = (await asCustomer(request(app).get(`${API}/cart`))).body.data;
      expect(cart.summary.subtotal).toBe(3400);
      const order = (await createOrder(
        {
          shippingAddress: { ...address },
          billingAddress: { ...address },
          paymentMethod: "COD",
          sameAsShipping: true,
          createAccount: false,
          shippingMethodId: shippingId,
          expectedTotal: 3400,
        } as never,
        customer.id,
      )) as unknown as { id: string };
      const row = await orderRow(order.id);
      expect(Number(row.subtotal)).toBe(3400);
      expect(Number(row.shippingCost)).toBe(0);
      expect(row.items).toHaveLength(3);
      expect(await prisma.cartKit.count({ where: { cartId } })).toBe(0);
      expect(await prisma.cartItem.count({ where: { cartId } })).toBe(0);
      expect(await stock()).toMatchObject({ plain: 16, s: 8, full: 99 });
    });

    it("CK10 an order from a cart with a kit that is gone is refused and the cart is kept", async () => {
      await add({ kitId: kitB, quantity: 1 });
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: false } });
      await expect(
        createOrder(
          {
            shippingAddress: { ...address },
            billingAddress: { ...address },
            paymentMethod: "COD",
            sameAsShipping: true,
            createAccount: false,
            shippingMethodId: shippingId,
          } as never,
          customer.id,
        ),
      ).rejects.toThrow(/no longer available/);
      expect(await prisma.cartKit.count({ where: { cartId } })).toBe(1);
    });

    it("CK11 a cart with only kits is not 'empty' for an order", async () => {
      await add({ kitId: kitB, quantity: 1 });
      const order = (await createOrder(
        {
          shippingAddress: { ...address },
          billingAddress: { ...address },
          paymentMethod: "COD",
          sameAsShipping: true,
          createAccount: false,
          shippingMethodId: shippingId,
        } as never,
        customer.id,
      )) as unknown as { id: string };
      expect(Number((await orderRow(order.id)).subtotal)).toBe(1300);
    });
  });

  // ───────────────────────── Saved checkout ─────────────────────────

  describe("DK saved checkout", () => {
    const draft = (extra: Record<string, unknown> = {}) =>
      createOrUpdateDraft({
        guestEmail: `${runId}-draft${(counter += 1)}@example.test`,
        shippingAddress: { ...address },
        billingAddress: { ...address },
        sameAsShipping: true,
        items: [],
        kits: [{ kitId: kitA, quantity: 2, choices: choiceS() }],
        paymentMethod: "COD",
        subtotal: 1,
        total: 1,
        shippingMethodId: shippingId,
        ...extra,
      } as never);

    it("DK1 a checkout with only kits saves, and resume prices the kits today (never the saved totals)", async () => {
      const saved = await draft();
      const resumed = await resumeDraft(saved.resumeToken);
      expect(resumed.draftOrder.kits).toEqual([{ kitId: kitA, quantity: 2, choices: choiceS() }]);
      expect(resumed.revalidated.kits).toHaveLength(1);
      expect(resumed.revalidated.kits[0]).toMatchObject({ lineTotal: 2400, available: true });
      expect(resumed.revalidated.subtotal).toBe(2400);
      expect(resumed.revalidated.total).toBe(2600);
      expect(resumed.changes).toEqual([]);
    });

    it("DK2 resume reports a kit that has since gone, and leaves it out of the total", async () => {
      const saved = await draft({ kits: [{ kitId: kitB, quantity: 1 }] });
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: false } });
      const resumed = await resumeDraft(saved.resumeToken);
      expect(resumed.revalidated.subtotal).toBe(0);
      expect(resumed.changes.some((c) => c.type === "kit" && c.kitId === kitB)).toBe(true);
    });

    it("DK3 saving refuses a kit that is not on sale; neither items nor kits is a validation error", async () => {
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: false } });
      await expect(draft({ kits: [{ kitId: kitB, quantity: 1 }] })).rejects.toThrow(
        /no longer available/,
      );
      const parsed = createDraftOrderSchema.safeParse({
        guestEmail: "a@example.test",
        shippingAddress: { ...address },
        items: [],
        paymentMethod: "COD",
        subtotal: 0,
        total: 0,
      });
      expect(parsed.success).toBe(false);
      const withKit = createDraftOrderSchema.safeParse({
        guestEmail: "a@example.test",
        shippingAddress: { ...address },
        kits: [{ kitId: kitB, quantity: 1 }],
        paymentMethod: "COD",
        subtotal: 0,
        total: 0,
      });
      expect(withKit.success).toBe(true);
    });

    it("DK4 the abandoned-checkout email lists a kit as one line at its set price", async () => {
      const saved = await draft({
        items: [{ productId: full, quantity: 1 }],
        kits: [{ kitId: kitA, quantity: 2, choices: choiceS() }],
      });
      const row = await prisma.draftOrder.findFirstOrThrow({ where: { id: saved.draftOrderId } });
      const email = await savedCheckoutEmail(row);
      expect(email.items).toEqual([
        { name: `${runId} full`, quantity: 1, price: 1000, total: 1000 },
        { name: `${runId} kit a`, quantity: 2, price: 1200, total: 2400 },
      ]);
    });
  });

  // ───────────────────────── Manual orders ─────────────────────────

  describe("MK manual orders", () => {
    const manual = (
      staff: TestUser,
      kits: Array<Record<string, unknown>>,
      items: Array<Record<string, unknown>> = [],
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
          kits,
          shippingMethodId: shippingId,
          paymentMethod: "COD",
          paymentReceived: false,
          channel: "PHONE",
          expectedTotal: 0,
          ...extra,
        } as never,
        staff.id,
      ).catch((error: unknown) => error as Error);
    const place = async (
      staff: TestUser,
      kits: Array<Record<string, unknown>>,
      items: Array<Record<string, unknown>> = [],
    ) => {
      const probe = await manual(staff, kits, items, { expectedTotal: 999999 });
      const match = /Recalculated total: ([0-9]+(?:\.[0-9]+)?)/.exec(
        (probe as Error).message ?? "",
      );
      const total = Number(match?.[1]);
      expect(Number.isFinite(total)).toBe(true);
      const result = await manual(staff, kits, items, { expectedTotal: total });
      if (result instanceof Error) throw result;
      return { order: result as unknown as { id: string }, total };
    };

    it("MK1 a manual order with a kit: parts as lines at the kit price; a moderator may sell a kit", async () => {
      const { order, total } = await place(moderator, [
        { kitId: kitA, quantity: 1, choices: choiceL() },
      ]);
      const row = await orderRow(order.id);
      expect(Number(row.subtotal)).toBe(1200);
      expect(total).toBe(1400); // + Rs. 200 delivery (below the free-delivery threshold)
      expect(row.items).toHaveLength(2);
      expect(row.items.every((i) => i.kitId === kitA && i.dealType === "KIT")).toBe(true);
      expect(row.source).toBe("MANUAL");
      expect(await stock()).toMatchObject({ plain: 18, l: 9 });
    });

    it("MK2 kits and items together; spend and save and a manual discount still work on the items only", async () => {
      await setSwitch("spendAndSave", true);
      await prisma.spendDeal.create({
        data: {
          name: `${runId} sd manual`,
          minimum: 1000,
          discountType: "FIXED_AMOUNT",
          value: 150,
          startsAt: new Date(Date.now() - DAY),
          endsAt: new Date(Date.now() + DAY),
        },
      });
      // Kit alone does not reach the minimum: nothing applied.
      const alone = await place(admin, [{ kitId: kitB, quantity: 1 }]);
      expect(Number((await orderRow(alone.order.id)).discountAmount)).toBe(0);
      // With a full-price item worth 1,000 the deal applies, on that item alone.
      const mixed = await place(
        admin,
        [{ kitId: kitB, quantity: 1 }],
        [{ productId: full, quantity: 1 }],
      );
      const row = await orderRow(mixed.order.id);
      expect(Number(row.subtotal)).toBe(2300);
      expect(Number(row.discountAmount)).toBe(150);
      expect(row.spendDealName).toBe(`${runId} sd manual`);
    });

    it("MK3 a kit that is gone or short of stock is refused (400); neither items nor kits is a validation error", async () => {
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: false } });
      const gone = await manual(admin, [{ kitId: kitB, quantity: 1 }]);
      expect(gone).toBeInstanceOf(Error);
      expect((gone as Error).message).toMatch(/no longer available/);
      await prisma.kit.update({ where: { id: kitB }, data: { isActive: true } });
      await prisma.product.update({ where: { id: plain }, data: { stockQuantity: 0 } });
      const short = await manual(admin, [{ kitId: kitB, quantity: 1 }]);
      expect((short as Error).message).toMatch(/Insufficient stock/);
      const res = await request(app)
        .post(`${API}/admin/orders/manual`)
        .set("Authorization", admin.bearer)
        .send({});
      expect([401, 404, 422]).toContain(res.status);
    });
  });
});
