/**
 * Spec 057 phase 3b — the price quote and the order pricing, against a real database.
 *
 * The rule under test: the quote and the order are priced by the same code, so the total the quote shows is the
 * total the order charges. Also: quantity deals, spend and save, the promo rules (only the bigger saving, a losing
 * code is not used, a code works on full-price goods only), unavailable lines, kits, limits and staff access.
 *
 * Case ids: QT quote, OP order parity, PR promo rules, LM limits and access, X everything off.
 * Local test database only (`describeDb`); no mailer, XPay or Cloudinary.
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
announceSkippedDbSuite("basket-quote.db");

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: orderRoutes } = await import("@routes/order.routes.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { createOrder } = await import("@services/order.service.js");

const API = "/api/v1";
const app = express();
app.set("trust proxy", true);
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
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

describeDb("Price quote and order pricing (spec 057 phase 3b)", () => {
  const runId = `bq${Date.now().toString(36)}`;
  const CODE = runId.toUpperCase();
  let admin: TestUser;
  let customer: TestUser;
  let categoryId = "";
  let p1 = ""; // Rs. 1,000, quantity-deal target
  let pens = ""; // Rs. 1,000, stays full price
  let notebook = ""; // Rs. 200
  let hidden = ""; // Rs. 300, switched off in the shop
  let optioned = ""; // has options
  let optionId = "";
  let shippingId = "";
  const original = new Map<string, string | null>();
  const promoIds: Record<string, string> = {};
  let counter = 0;
  let ipCounter = 0;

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

  /** Each call gets its own address, so the rate limiter never carries over between cases. */
  const quote = (body: Record<string, unknown>, ip = `10.9.${(ipCounter += 1)}.1`) =>
    request(app)
      .post(`${API}/orders/quote`)
      .set("X-Forwarded-For", ip)
      .send({ shippingMethodId: shippingId, ...body });
  const quoteData = async (body: Record<string, unknown>) => {
    const res = await quote(body);
    expect(res.status).toBe(200);
    return res.body.data.quote;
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
  const quantityDeal = (
    productIds: string[],
    tiers = [
      { minQuantity: 3, type: "PERCENTAGE", value: 10 },
      { minQuantity: 6, type: "PERCENTAGE", value: 20 },
    ],
  ) =>
    prisma.quantityDeal.create({
      data: {
        name: `${runId} qd ${(counter += 1)}`,
        scope: "SAME_PRODUCT",
        targets: { products: productIds },
        tiers,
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

  const address = {
    fullName: "Quote Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "1 Quote Lane",
    city: "Lahore",
    state: "Punjab",
    postalCode: "54000",
    country: "Pakistan",
  };
  const place = (
    items: Array<{ productId: string; quantity: number; variantId?: string }>,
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
      guestFullName: "Quote Buyer",
      shippingMethodId: shippingId,
      items,
      ...extra,
    } as never) as unknown as Promise<{ id: string }>;
  const orderRow = (id: string) =>
    prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });

  // Take turns with the other deal suites: they share the global deal switches (see the helper).
  beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS);

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${runId}-admin@example.test`);
    customer = await createTestUser("USER", `${runId}-user@example.test`);
    for (const key of SETTING_KEYS) {
      original.set(key, (await prisma.storeSetting.findUnique({ where: { key } }))?.value ?? null);
    }

    categoryId = (
      await prisma.category.create({ data: { name: `${runId} cat`, slug: `${runId}-cat` } })
    ).id;
    const make = async (suffix: string, price: number, extra: Record<string, unknown> = {}) => {
      const product = await prisma.product.create({
        data: {
          name: `${runId} ${suffix}`,
          slug: `${runId}-${suffix}`,
          sku: `${runId}-${suffix}-sku`,
          price,
          stockQuantity: 100,
          ...extra,
        },
      });
      await prisma.productCategory.create({ data: { productId: product.id, categoryId } });
      return product.id;
    };
    p1 = await make("p1", 1000);
    pens = await make("pens", 1000);
    notebook = await make("notebook", 200);
    hidden = await make("hidden", 300, { isActive: false });
    optioned = await make("optioned", 800);
    optionId = (
      await prisma.productVariant.create({
        data: {
          productId: optioned,
          sku: `${runId}-opt`,
          name: "Large",
          price: 600,
          stockQuantity: 10,
          attributes: JSON.stringify({ Size: "Large" }),
        },
      })
    ).id;

    // Free delivery from Rs. 3,000, otherwise Rs. 200.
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

    const promo = async (suffix: string, value: number, minOrderValue?: number) => {
      const row = await prisma.promoCode.create({
        data: {
          code: `${CODE}${suffix}`,
          discountType: "PERCENTAGE",
          discountValue: value,
          minOrderValue: minOrderValue ?? null,
          startDate: new Date(Date.now() - DAY),
          endDate: new Date(Date.now() + 30 * DAY),
        },
      });
      promoIds[suffix] = row.id;
    };
    await promo("LOW", 3);
    await promo("HIGH", 10);
    await promo("MIN", 10, 3000);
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
      const productIds = [p1, pens, notebook, hidden, optioned];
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
      await prisma.emailLog.deleteMany({ where: { email: { startsWith: runId } } });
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

  // ───────────────────────── Quote ─────────────────────────

  describe("QT quote", () => {
    it("QT1 prices a plain cart and adds delivery below the free threshold", async () => {
      await allOff();
      const q = await quoteData({ items: [{ productId: p1, quantity: 2 }] });
      expect(q.lines).toHaveLength(1);
      expect(q.lines[0]).toMatchObject({
        regularUnitPrice: 1000,
        unitPrice: 1000,
        lineTotal: 2000,
        dealType: null,
        nextTier: null,
        inStock: true,
      });
      expect(q.totals).toMatchObject({
        subtotal: 2000,
        discountAmount: 0,
        discountSource: null,
        shippingCost: 200,
        total: 2200,
      });
      expect(q.shipping).toEqual({ methodId: shippingId, cost: 200 });
    });

    it("QT2 an empty cart quotes zero, and with no delivery method delivery is 0", async () => {
      const res = await request(app)
        .post(`${API}/orders/quote`)
        .set("X-Forwarded-For", "10.8.0.1")
        .send({ items: [] });
      expect(res.status).toBe(200);
      expect(res.body.data.quote.totals).toMatchObject({ subtotal: 0, total: 0, shippingCost: 0 });
      expect(res.body.data.quote.shipping).toBeNull();
    });

    it("QT3 a quantity deal lowers every unit once the minimum is reached, and hints before", async () => {
      await allOn();
      await quantityDeal([p1]);
      const two = await quoteData({ items: [{ productId: p1, quantity: 2 }] });
      expect(two.lines[0].unitPrice).toBe(1000);
      expect(two.lines[0].nextTier).toMatchObject({
        minQuantity: 3,
        unitsToAdd: 1,
        unitPriceAtTier: 900,
      });
      const three = await quoteData({ items: [{ productId: p1, quantity: 3 }] });
      expect(three.lines[0]).toMatchObject({
        unitPrice: 900,
        lineTotal: 2700,
        dealType: "QUANTITY",
        savingsPerUnit: 100,
      });
      expect(three.lines[0].nextTier).toMatchObject({ minQuantity: 6, unitPriceAtTier: 800 });
      expect(three.itemSavings.amount).toBe(300);
      expect(three.totals.subtotal).toBe(2700);
    });

    it("QT4 the same product on two lines counts together toward the minimum", async () => {
      await allOn();
      await quantityDeal([optioned]);
      const q = await quoteData({
        items: [
          { productId: optioned, variantId: optionId, quantity: 2 },
          { productId: optioned, variantId: optionId, quantity: 1 },
        ],
      });
      expect(q.lines.map((l: { unitPrice: number }) => l.unitPrice)).toEqual([540, 540]);
    });

    it("QT5 spend and save takes its saving off full-price goods and hints before the minimum", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const short = await quoteData({ items: [{ productId: pens, quantity: 2 }] });
      expect(short.spend.applied).toBeNull();
      expect(short.spend.hint).toMatchObject({ remaining: 1000, savingAtMinimum: 200 });
      const reached = await quoteData({ items: [{ productId: pens, quantity: 3 }] });
      expect(reached.spend.applied).toMatchObject({ saving: 200, minimum: 3000 });
      expect(reached.totals).toMatchObject({
        subtotal: 3000,
        discountAmount: 200,
        discountSource: "SPEND_AND_SAVE",
        // Free delivery uses the goods before this saving (3,000 ≥ 3,000), as with promo codes.
        shippingCost: 0,
        total: 2800,
      });
    });

    it("QT6 spend and save counts only full-price items", async () => {
      await allOn();
      await sale([notebook], 50);
      await spendDeal(3000, 200);
      // Notebooks (Rs. 100 each on sale) do not count; pens do.
      const q = await quoteData({
        items: [
          { productId: notebook, quantity: 40 },
          { productId: pens, quantity: 2 },
        ],
      });
      expect(q.totals.subtotal).toBe(40 * 100 + 2000);
      expect(q.spend.applied).toBeNull();
      expect(q.spend.hint.remaining).toBe(1000);
    });

    it("QT7 a sale and a quantity deal on one item: the lowest price wins, from the regular price", async () => {
      await allOn();
      await sale([p1], 5);
      await quantityDeal([p1]);
      const q = await quoteData({ items: [{ productId: p1, quantity: 3 }] });
      expect(q.lines[0]).toMatchObject({
        unitPrice: 900,
        dealType: "QUANTITY",
        regularUnitPrice: 1000,
      });
    });

    it("QT8 reports a missing product, an unchosen option and a bad option; prices the rest", async () => {
      const q = await quoteData({
        items: [
          { productId: p1, quantity: 1 },
          { productId: "no-such-product", quantity: 1 },
          { productId: optioned, quantity: 1 },
          { productId: optioned, variantId: "no-such-option", quantity: 1 },
          { productId: hidden, quantity: 1 },
        ],
      });
      expect(q.lines.map((l: { index: number }) => l.index)).toEqual([0]);
      expect(
        q.unavailable.map((u: { index: number; reason: string }) => [u.index, u.reason]),
      ).toEqual([
        [1, "PRODUCT_UNAVAILABLE"],
        [2, "OPTION_REQUIRED"],
        [3, "OPTION_UNAVAILABLE"],
        [4, "PRODUCT_UNAVAILABLE"],
      ]);
      expect(q.totals.subtotal).toBe(1000);
    });

    it("QT9 a short stock is flagged but still priced", async () => {
      const q = await quoteData({ items: [{ productId: p1, quantity: 500 }] });
      expect(q.lines[0]).toMatchObject({
        inStock: false,
        availableQuantity: 100,
        lineTotal: 500000,
      });
    });

    it("QT10 refuses an invalid delivery method, malformed kits and out-of-range bodies", async () => {
      expect((await quote({ items: [], shippingMethodId: "nope" })).status).toBe(400);
      // Kits are real since phase 4b: a malformed kit entry is a body error (422), not a refusal of all kits.
      expect((await quote({ items: [{ productId: p1, quantity: 1 }], kits: [{}] })).status).toBe(
        422,
      );
      expect((await quote({ items: [{ productId: p1, quantity: 0 }] })).status).toBe(422);
      expect((await quote({ items: [{ productId: p1, quantity: 1001 }] })).status).toBe(422);
      expect((await quote({ items: [{ productId: p1, quantity: 1.5 }] })).status).toBe(422);
      const tooMany = Array.from({ length: 51 }, () => ({ productId: p1, quantity: 1 }));
      expect((await quote({ items: tooMany })).status).toBe(422);
      expect((await quote({})).status).toBe(422);
      const okKits = await quote({ items: [{ productId: p1, quantity: 1 }], kits: [] });
      expect(okKits.status).toBe(200);
      expect(okKits.body.data.quote.kits).toEqual([]);
    });
  });

  // ───────────────────────── Promo rules ─────────────────────────

  describe("PR promo codes (§5.3)", () => {
    it("PR1 a code that saves more than spend and save applies, and spend and save does not", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const q = await quoteData({
        items: [{ productId: pens, quantity: 4 }],
        promoCode: `${CODE}HIGH`,
      });
      expect(q.promo).toMatchObject({ status: "applied", discountAmount: 400 });
      expect(q.spend.applied).toMatchObject({ saving: 200 });
      expect(q.totals).toMatchObject({ discountAmount: 400, discountSource: "PROMO", total: 3600 });
    });

    it("PR2 a code that saves less loses: it is reported, with why, and not applied", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const q = await quoteData({
        items: [{ productId: pens, quantity: 4 }],
        promoCode: `${CODE}LOW`,
      });
      expect(q.promo).toMatchObject({ status: "beaten", wouldSave: 120 });
      expect(q.promo.message).toContain("not used");
      expect(q.totals).toMatchObject({
        discountAmount: 200,
        discountSource: "SPEND_AND_SAVE",
        total: 3800,
      });
    });

    it("PR3 a tie goes to spend and save", async () => {
      await allOn();
      await spendDeal(1000, 30);
      const q = await quoteData({
        items: [{ productId: pens, quantity: 1 }],
        promoCode: `${CODE}LOW`,
      });
      // 3% of Rs. 1,000 = Rs. 30, the same as the deal.
      expect(q.promo.status).toBe("beaten");
      expect(q.totals.discountSource).toBe("SPEND_AND_SAVE");
    });

    it("PR4 a code has nothing to work on when every item is on sale", async () => {
      await allOn();
      await sale([notebook], 20);
      const q = await quoteData({
        items: [{ productId: notebook, quantity: 5 }],
        promoCode: `${CODE}LOW`,
      });
      expect(q.promo).toEqual({
        status: "invalid",
        message: "This promo code does not apply to sale items",
      });
      expect(q.totals.discountAmount).toBe(0);
    });

    it("PR5 the code's minimum and percentage use full-price goods only", async () => {
      await allOn();
      await sale([p1], 20);
      // Rs. 3,200 of sale items plus Rs. 1,000 of pens: the Rs. 3,000 minimum is not met by the pens.
      const low = await quoteData({
        items: [
          { productId: p1, quantity: 4 },
          { productId: pens, quantity: 1 },
        ],
        promoCode: `${CODE}MIN`,
      });
      expect(low.promo.status).toBe("invalid");
      expect(low.promo.message).toContain("Minimum order value");
      expect(low.promo.message).toContain("not on sale");
      // Pens reach the minimum: 10% is taken from the pens, not from the whole Rs. 6,200.
      const enough = await quoteData({
        items: [
          { productId: p1, quantity: 4 },
          { productId: pens, quantity: 3 },
        ],
        promoCode: `${CODE}MIN`,
      });
      expect(enough.promo).toMatchObject({ status: "applied", discountAmount: 300 });
    });

    it("PR6 an unknown code is reported as invalid without failing the quote", async () => {
      const q = await quoteData({ items: [{ productId: p1, quantity: 1 }], promoCode: "NOPE" });
      expect(q.promo).toEqual({ status: "invalid", message: "Invalid promo code" });
      expect(q.totals.discountAmount).toBe(0);
    });

    it("PR7 a quote never counts a code as used", async () => {
      await allOff();
      await quoteData({ items: [{ productId: p1, quantity: 1 }], promoCode: `${CODE}HIGH` });
      const row = await prisma.promoCode.findUniqueOrThrow({ where: { id: promoIds.HIGH! } });
      expect(row.usageCount).toBe(0);
    });
  });

  // ───────────────────────── The order matches the quote ─────────────────────────

  describe("OP the order is priced as the quote is", () => {
    it("OP1 a quantity-deal order charges the quoted total and keeps the deal on its lines", async () => {
      await allOn();
      const deal = await quantityDeal([p1]);
      const items = [
        { productId: p1, quantity: 3 },
        { productId: pens, quantity: 1 },
      ];
      const q = await quoteData({ items });
      const order = await place(items, { expectedTotal: q.totals.total });
      const row = await orderRow(order.id);
      expect(Number(row.total)).toBe(q.totals.total);
      expect(Number(row.subtotal)).toBe(q.totals.subtotal);
      const line = row.items.find((i) => i.productId === p1)!;
      expect(Number(line.unitPrice)).toBe(900);
      expect(Number(line.totalPrice)).toBe(2700);
      expect(Number(line.regularUnitPrice)).toBe(1000);
      expect(line.dealType).toBe("QUANTITY");
      expect(line.dealName).toBe(deal.name);
      expect(Number(row.autoDiscountAmount)).toBe(300);
      expect(row.autoDiscountName).toBe(deal.name);
    });

    it("OP2 a spend-and-save order stores the saving in discountAmount with the deal's name", async () => {
      await allOn();
      const deal = await spendDeal(3000, 200);
      const items = [{ productId: pens, quantity: 4 }];
      const q = await quoteData({ items });
      const order = await place(items, { expectedTotal: q.totals.total });
      const row = await orderRow(order.id);
      expect(Number(row.discountAmount)).toBe(200);
      expect(row.spendDealName).toBe(deal.name);
      expect(row.promoCodeId).toBeNull();
      expect(Number(row.total)).toBe(q.totals.total);
      expect(Number(row.total)).toBe(3800);
    });

    it("OP3 a code that loses is dropped: not stored, not counted as used, the order still goes through", async () => {
      await allOn();
      const deal = await spendDeal(3000, 200);
      const items = [{ productId: pens, quantity: 4 }];
      const q = await quoteData({ items, promoCode: `${CODE}LOW` });
      const order = await place(items, { promoCode: `${CODE}LOW`, expectedTotal: q.totals.total });
      const row = await orderRow(order.id);
      expect(row.promoCodeId).toBeNull();
      expect(row.spendDealName).toBe(deal.name);
      expect(Number(row.discountAmount)).toBe(200);
      const promo = await prisma.promoCode.findUniqueOrThrow({ where: { id: promoIds.LOW! } });
      expect(promo.usageCount).toBe(0);
    });

    it("OP4 a code that wins is stored and counted, and spend and save is not", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const items = [{ productId: pens, quantity: 4 }];
      const q = await quoteData({ items, promoCode: `${CODE}HIGH` });
      const order = await place(items, { promoCode: `${CODE}HIGH`, expectedTotal: q.totals.total });
      const row = await orderRow(order.id);
      expect(row.promoCodeId).toBe(promoIds.HIGH);
      expect(row.spendDealName).toBeNull();
      expect(Number(row.discountAmount)).toBe(400);
      const promo = await prisma.promoCode.findUniqueOrThrow({ where: { id: promoIds.HIGH! } });
      expect(promo.usageCount).toBe(1);
    });

    it("OP5 refuses a total the shopper saw before spend and save beat their code", async () => {
      await allOn();
      await spendDeal(3000, 200);
      const items = [{ productId: pens, quantity: 4 }];
      // What the shopper would have seen had the code applied: 4,000 − 120 = 3,880.
      await expect(place(items, { promoCode: `${CODE}LOW`, expectedTotal: 3880 })).rejects.toThrow(
        /mismatch/i,
      );
    });

    it("OP6 refuses a code on an order with nothing at full price", async () => {
      await allOn();
      await sale([notebook], 20);
      await expect(
        place([{ productId: notebook, quantity: 2 }], { promoCode: `${CODE}LOW` }),
      ).rejects.toThrow(/sale items/i);
    });

    it("OP7 refuses an unknown code with the same message as before", async () => {
      await expect(place([{ productId: p1, quantity: 1 }], { promoCode: "NOPE" })).rejects.toThrow(
        /invalid promo code/i,
      );
    });

    it("OP8 the quote total equals the order total for a mixed basket with a sale, a deal and a code", async () => {
      await allOn();
      await sale([notebook], 25);
      await quantityDeal([p1]);
      await spendDeal(2000, 100);
      const items = [
        { productId: p1, quantity: 6 },
        { productId: notebook, quantity: 3 },
        { productId: pens, quantity: 2 },
        { productId: optioned, variantId: optionId, quantity: 1 },
      ];
      const q = await quoteData({ items, promoCode: `${CODE}LOW` });
      const order = await place(items, { promoCode: `${CODE}LOW`, expectedTotal: q.totals.total });
      const row = await orderRow(order.id);
      expect(Number(row.total)).toBe(q.totals.total);
      expect(row.items.reduce((sum, i) => sum + Number(i.totalPrice), 0)).toBe(q.totals.subtotal);
    });

    it("OP9 pricing is decided at placement: a deal switched off after the quote is not charged", async () => {
      await allOn();
      const deal = await quantityDeal([p1]);
      const items = [{ productId: p1, quantity: 3 }];
      const q = await quoteData({ items });
      expect(q.totals.subtotal).toBe(2700);
      await prisma.quantityDeal.update({ where: { id: deal.id }, data: { isActive: false } });
      await expect(place(items, { expectedTotal: q.totals.total })).rejects.toThrow(/mismatch/i);
      const order = await place(items);
      expect(Number((await orderRow(order.id)).subtotal)).toBe(3000);
    });
  });

  // ───────────────────────── Limits and access ─────────────────────────

  describe("LM limits and access", () => {
    it("LM1 re-quoting a valid code never runs out, but guessing wrong codes does", async () => {
      await allOff();
      const ip = "10.7.7.7";
      for (let i = 0; i < 14; i += 1) {
        const res = await quote(
          { items: [{ productId: p1, quantity: 1 }], promoCode: `${CODE}HIGH` },
          ip,
        );
        expect(res.status).toBe(200);
      }
      const guesser = "10.7.7.8";
      const statuses: number[] = [];
      for (let i = 0; i < 12; i += 1) {
        const res = await quote(
          { items: [{ productId: p1, quantity: 1 }], promoCode: `GUESS${i}` },
          guesser,
        );
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
      expect(statuses.slice(10)).toEqual([429, 429]);
      // The same visitor can still quote without a code.
      expect((await quote({ items: [{ productId: p1, quantity: 1 }] }, guesser)).status).toBe(200);
    });

    it("LM2 a signed-in customer can quote (their own per-user promo limit applies)", async () => {
      const res = await quote({ items: [{ productId: p1, quantity: 1 }] }).set(
        "Authorization",
        customer.bearer,
      );
      expect(res.status).toBe(200);
    });

    it("LM3 the staff quote prices a hidden product; shoppers and customers are refused", async () => {
      const body = { items: [{ productId: hidden, quantity: 2 }] };
      const publicQuote = await quoteData(body);
      expect(publicQuote.lines).toHaveLength(0);
      const staffUrl = `${API}/admin/orders/quote`;
      expect((await request(app).post(staffUrl).send(body)).status).toBe(401);
      const asUser = await request(app)
        .post(staffUrl)
        .set("Authorization", customer.bearer)
        .send(body);
      expect(asUser.status).toBe(403);
      const asStaff = await asAdmin(request(app).post(staffUrl)).send(body);
      expect(asStaff.status).toBe(200);
      expect(asStaff.body.data.quote.lines[0]).toMatchObject({ unitPrice: 300, lineTotal: 600 });
    });
  });

  describe("X everything switched off", () => {
    it("X1 with every switch off a deal-shaped basket is plain, and an order matches the old rules", async () => {
      await allOff();
      await sale([notebook], 50);
      await quantityDeal([p1]);
      await spendDeal(1000, 500);
      const items = [
        { productId: p1, quantity: 6 },
        { productId: notebook, quantity: 4 },
      ];
      const q = await quoteData({ items, promoCode: `${CODE}LOW` });
      expect(q.lines.map((l: { unitPrice: number }) => l.unitPrice)).toEqual([1000, 200]);
      expect(q.spend).toEqual({ applied: null, hint: null });
      // 3% of the whole Rs. 6,800: with no deal live the code works on everything, as before.
      expect(q.promo).toMatchObject({ status: "applied", discountAmount: 204 });
      const order = await place(items, { promoCode: `${CODE}LOW`, expectedTotal: q.totals.total });
      const row = await orderRow(order.id);
      expect(Number(row.discountAmount)).toBe(204);
      expect(row.spendDealName).toBeNull();
      expect(Number(row.autoDiscountAmount)).toBe(0);
      expect(row.items.every((i) => i.dealType === null)).toBe(true);
    });
  });
});
