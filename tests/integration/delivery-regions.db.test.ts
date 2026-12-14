/**
 * Spec 063: the same delivery charge on every path (quote, web order, saved checkout, manual order), per region.
 *
 * The switch is one shop-wide row and other suites place orders at the same time, so it is never written here: only
 * this file's view of it is turned on. Local test database only (`describeDb`).
 */
import { jest, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import DatabaseClient, { prisma } from "@config/database.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";

jest.setTimeout(60_000);
announceSkippedDbSuite("delivery-regions.db");

let regional = true;
const actual = await import("@services/store-settings.service.js");
jest.unstable_mockModule("@services/store-settings.service.js", () => ({
  ...actual,
  isFeatureEnabled: (id: Parameters<typeof actual.isFeatureEnabled>[0]) =>
    id === "regionalDelivery" ? Promise.resolve(regional) : actual.isFeatureEnabled(id),
}));

const { quoteBasket } = await import("@services/quote.service.js");
const { createOrder } = await import("@services/order.service.js");
const { createManualOrder } = await import("@services/manual-order.service.js");
const { createOrUpdateDraft, resumeDraft } = await import("@services/draft-order.service.js");
const { default: shippingRoutes } = await import("@routes/shippingMethod.routes.js");
const { errorHandler } = await import("@middleware/error.middleware.js");

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/shipping-methods", shippingRoutes);
app.use(errorHandler);

const PLACES = [
  ["KARACHI", "Sindh", "Karachi", 400],
  ["SINDH", "Sindh", "Hyderabad", 450],
  ["PUNJAB", "Punjab", "Lahore", 500],
  ["KPK", "Khyber Pakhtunkhwa", "Peshawar", 600],
  ["BALOCHISTAN", "Balochistan", "Quetta", 700],
  ["ISLAMABAD", "Islamabad Capital Territory", "Islamabad", 550],
  ["AJK", "Azad Kashmir", "Mirpur", 800],
  ["GB", "Gilgit-Baltistan", "Gilgit", 900],
] as const;
const RATES = PLACES.slice(1).map(([region, , , charge]) => ({
  region,
  charge,
  duration: "3-5 business days",
}));

describeDb("Delivery prices by region (spec 063)", () => {
  const runId = `dr${Date.now().toString(36)}`;
  let productId = ""; // Rs. 1,000
  let standardId = "";
  let overnightId = "";
  let admin: TestUser;
  let moderator: TestUser;
  let customer: TestUser;
  let count = 0;

  const address = (state: string, city: string) => ({
    fullName: "Region Buyer",
    phoneNumber: "+923005550063",
    addressLine1: "1 Region Lane",
    city,
    state,
    postalCode: "54000",
    country: "Pakistan",
  });
  const quote = (
    destination: { state: string; city: string } | undefined,
    methodId = standardId,
    quantity = 1,
  ) => quoteBasket({ items: [{ productId, quantity }], shippingMethodId: methodId, destination });
  const order = (state: string, city: string, methodId = standardId, quantity = 1) =>
    createOrder({
      shippingAddress: address(state, city),
      paymentMethod: "COD",
      sameAsShipping: true,
      createAccount: false,
      guestEmail: `${runId}-${(count += 1)}@example.test`,
      guestPhone: "+923005550063",
      guestFullName: "Region Buyer",
      shippingMethodId: methodId,
      items: [{ productId, quantity }],
    } as never);
  const manual = (state: string | undefined, city: string, expectedTotal: number, extra = {}) =>
    createManualOrder(
      {
        channel: "WHATSAPP",
        fullName: "Region Buyer",
        phoneNumber: "+923005550063",
        addressLine1: "1 Region Lane",
        city,
        state,
        items: [{ productId, quantity: 1 }],
        shippingMethodId: standardId,
        paymentMethod: "COD",
        expectedTotal,
        ...extra,
      },
      admin.id,
    );
  const draftPrice = async (state: string, city: string, methodId = standardId) => {
    const saved = await createOrUpdateDraft({
      guestEmail: `${runId}-draft@example.test`,
      shippingAddress: address(state, city),
      sameAsShipping: true,
      items: [{ productId, quantity: 1 }],
      paymentMethod: "COD",
      subtotal: 1000,
      shippingCost: 1,
      discountAmount: 0,
      total: 1001,
      shippingMethodId: methodId,
    } as never);
    return resumeDraft(saved.resumeToken);
  };
  const putRates = (user: TestUser, rates: unknown, id = standardId) =>
    request(app)
      .put(`/shipping-methods/admin/${id}/rates`)
      .set("Authorization", user.bearer)
      .send({ rates });

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${runId}-admin@example.test`);
    moderator = await createTestUser("MODERATOR", `${runId}-mod@example.test`);
    customer = await createTestUser("USER", `${runId}-user@example.test`);
    productId = (
      await prisma.product.create({
        data: { name: runId, slug: runId, sku: runId, price: 1000, stockQuantity: 1000 },
      })
    ).id;
    const own = { duration: "2-4 business days", baseCost: 400, conditionalCost: 400 };
    standardId = (
      await prisma.shippingMethod.create({
        data: { ...own, name: "Std", code: `${runId}-std`, freeShippingThreshold: 4500 },
      })
    ).id;
    overnightId = (
      await prisma.shippingMethod.create({
        data: { ...own, name: "Overnight", code: `${runId}-on`, baseCost: 700, karachiOnly: true },
      })
    ).id;
  });

  beforeEach(async () => {
    regional = true;
    await prisma.shippingRate.deleteMany({ where: { shippingMethodId: standardId } });
    await prisma.shippingRate.createMany({
      data: RATES.map((rate) => ({ ...rate, shippingMethodId: standardId })),
    });
  });

  afterAll(async () => {
    try {
      await prisma.draftOrder.deleteMany({ where: { guestEmail: { startsWith: runId } } });
      await prisma.order.deleteMany({
        where: { shippingMethodId: { in: [standardId, overnightId] } },
      });
      await prisma.product.deleteMany({ where: { slug: runId } });
      await prisma.shippingMethod.deleteMany({ where: { code: { startsWith: runId } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: runId } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it.each(PLACES)("%s: one charge on all four paths", async (region, state, city, charge) => {
    const quoted = await quote({ state, city });
    expect(quoted.totals.shippingCost).toBe(charge);
    expect(quoted.totals.total).toBe(1000 + charge);
    expect(quoted.deliveryPending).toBe(false);

    const web = await order(state, city);
    expect(Number(web.shippingCost)).toBe(charge);
    expect(web.shippingRegion).toBe(region);
    expect(web.paymentMethod).toBe("COD");

    const staff = await manual(state, city, 1000 + charge);
    expect(Number(staff.shippingCost)).toBe(charge);
    expect(staff.shippingRegion).toBe(region);

    const resumed = await draftPrice(state, city);
    expect(resumed.revalidated.shippingCost).toBe(charge);
    expect(resumed.changes).toEqual([]);
  });

  it("gives free delivery in Karachi from the threshold, and elsewhere only once an amount is set", async () => {
    const lahore = { state: "Punjab", city: "Lahore" };
    expect(
      (await quote({ state: "Sindh", city: "Karachi" }, standardId, 5)).totals.shippingCost,
    ).toBe(0);
    expect((await quote(lahore, standardId, 5)).totals.shippingCost).toBe(500);
    await prisma.shippingRate.updateMany({
      where: { shippingMethodId: standardId, region: "PUNJAB" },
      data: { freeShippingThreshold: 5000 },
    });
    expect((await quote(lahore, standardId, 4)).totals.shippingCost).toBe(500);
    expect((await quote(lahore, standardId, 5)).totals.shippingCost).toBe(0);
  });

  it("offers Overnight in Karachi and refuses it in every other region, on every path", async () => {
    expect((await quote({ state: "Sindh", city: "Karachi" }, overnightId)).shipping?.methodId).toBe(
      overnightId,
    );
    for (const [, state, city] of PLACES.slice(1)) {
      const refused = { statusCode: 400, code: "DELIVERY_NOT_AVAILABLE" };
      await expect(quote({ state, city }, overnightId)).rejects.toMatchObject(refused);
      await expect(order(state, city, overnightId)).rejects.toMatchObject(refused);
      await expect(
        manual(state, city, 1700, { shippingMethodId: overnightId }),
      ).rejects.toMatchObject(refused);
      const resumed = await draftPrice(state, city, overnightId);
      expect(resumed.revalidated.shippingCost).toBe(0);
      expect(resumed.changes).toMatchObject([{ type: "shipping" }]);
    }
  });

  it("charges nothing yet without a province in a price, and refuses the order", async () => {
    for (const destination of [undefined, { state: "", city: "" }, { state: "Texas", city: "x" }]) {
      const quoted = await quote(destination);
      expect(quoted).toMatchObject({ deliveryPending: true, shipping: null });
      expect(quoted.totals).toMatchObject({ shippingCost: 0, total: 1000 });
    }
    const refused = { statusCode: 400, code: "DELIVERY_REGION_REQUIRED" };
    await expect(order("Texas", "Dallas")).rejects.toMatchObject(refused);
    await expect(manual(undefined, "Lahore", 1000)).rejects.toMatchObject(refused);
    expect((await draftPrice("Texas", "Dallas")).revalidated).toMatchObject({
      deliveryPending: true,
      shippingCost: 0,
      total: 1000,
    });
  });

  it("keeps an admin's own delivery fee on a manual order", async () => {
    const staff = await manual("Punjab", "Lahore", 1100, { shippingCost: 100 });
    expect(Number(staff.shippingCost)).toBe(100);
    expect(Number(staff.listShippingCost)).toBe(500);
  });

  it("switched off: the address plays no part, as before", async () => {
    regional = false;
    const quoted = await quote(undefined);
    expect(quoted).toMatchObject({ deliveryPending: false, totals: { shippingCost: 400 } });
    const web = await order("Punjab", "Lahore", overnightId);
    expect(Number(web.shippingCost)).toBe(700);
    expect(web.shippingRegion).toBeNull();
    const staff = await manual(undefined, "Karachi", 1400);
    expect((staff.shippingAddress as { state: string }).state).toBe("Sindh");
  });

  it("lets only an admin write rates", async () => {
    expect((await putRates(customer, RATES)).status).toBe(403);
    expect((await putRates(moderator, RATES)).status).toBe(403);
    const changed = RATES.map((rate) => ({ ...rate, charge: rate.charge + 1 }));
    const res = await putRates(admin, changed);
    expect(res.status).toBe(200);
    expect(res.body.data.rates).toHaveLength(7);
    expect((await quote({ state: "Punjab", city: "Lahore" })).totals.shippingCost).toBe(501);
    expect((await putRates(admin, RATES, overnightId)).status).toBe(400);
  });

  it("refuses a change that leaves a region with no method while prices by region are on", async () => {
    const some = RATES.filter((rate) => rate.region !== "GB");
    const refused = await putRates(admin, some);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("Gilgit-Baltistan");
    // Undone, not half done
    expect((await quote({ state: "Gilgit-Baltistan", city: "Gilgit" })).totals.shippingCost).toBe(
      900,
    );

    const off = await request(app)
      .put(`/shipping-methods/admin/${standardId}`)
      .set("Authorization", admin.bearer)
      .send({ isActive: false });
    expect(off.status).toBe(400);

    regional = false;
    expect((await putRates(admin, some)).status).toBe(200);
  });

  it("publishes the switch and only the active rates", async () => {
    await prisma.shippingRate.updateMany({
      where: { shippingMethodId: standardId, region: "GB" },
      data: { isActive: false },
    });
    const res = await request(app).get("/shipping-methods");
    expect(res.body.data.regionalDelivery).toBe(true);
    const method = res.body.data.shippingMethods.find((m: { id: string }) => m.id === standardId);
    expect(method).toMatchObject({ karachiOnly: false, offeredInKarachi: true });
    expect(method.rates.map((rate: { region: string }) => rate.region)).not.toContain("GB");
    expect(method.rates).toHaveLength(6);
  });
});
