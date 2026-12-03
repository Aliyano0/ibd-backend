/**
 * Spec 057 phase 3a — quantity deals and spend and save: admin API, live rules, previews.
 *
 * Drives the real admin router (access, validation, create/edit/switch/archive/copy, previews) and checks the
 * "is it live" rules (§3) at every level against a real database: type switch, deal switch, window, archive,
 * campaign. Local test database only (`describeDb`); no mailer, XPay or Cloudinary.
 *
 * Case ids: QA access, QV validation, QC create/edit, QS switch/archive/copy, QP preview, QL live,
 * SV/SC/SS/SP/SL for spend and save, B boundary, X everything-off.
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
announceSkippedDbSuite("basket-deals-api.db");

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { getLiveQuantityDeals, getLiveSpendDeals } = await import("@services/live-deals.service.js");
const { findNextBoundary } = await import("@services/deal-boundary.service.js");

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(`${API}/admin`, adminRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

const SETTING_KEYS = [
  "feature.quantity_deals",
  "feature.spend_and_save",
  "feature.timed_sales",
] as const;

describeDb("Quantity deals and spend and save admin API (spec 057 phase 3a)", () => {
  const runId = `bdeal${Date.now().toString(36)}`;
  let admin: TestUser;
  let customer: TestUser;
  let categoryId = "";
  let productId = "";
  let secondProductId = "";
  let cheapProductId = "";
  const original = new Map<string, string | null>();
  const quantityCreated: string[] = [];
  const spendCreated: string[] = [];
  const campaignsCreated: string[] = [];

  const asAdmin = (req: request.Test) => req.set("Authorization", admin.bearer);

  const setSwitch = async (id: string, enabled: boolean) => {
    const res = await asAdmin(request(app).patch(`${API}/admin/features/${id}`)).send({ enabled });
    expect(res.status).toBe(200);
  };

  const newQuantity = async (overrides: Record<string, unknown> = {}) => {
    const res = await asAdmin(request(app).post(`${API}/admin/quantity-deals`)).send({
      name: `${runId} qd ${quantityCreated.length}`,
      scope: "SAME_PRODUCT",
      targets: { products: [productId] },
      tiers: [
        { minQuantity: 3, type: "PERCENTAGE", value: 10 },
        { minQuantity: 6, type: "PERCENTAGE", value: 20 },
      ],
      startsAt: iso(-1),
      endsAt: iso(5),
      ...overrides,
    });
    if (res.status === 201) quantityCreated.push(res.body.data.quantityDeal.id);
    return res;
  };

  const newSpend = async (overrides: Record<string, unknown> = {}) => {
    const res = await asAdmin(request(app).post(`${API}/admin/spend-deals`)).send({
      name: `${runId} sd ${spendCreated.length}`,
      minimum: 3000,
      discountType: "FIXED_AMOUNT",
      value: 200,
      startsAt: iso(-1),
      endsAt: iso(5),
      ...overrides,
    });
    if (res.status === 201) spendCreated.push(res.body.data.spendDeal.id);
    return res;
  };

  const newCampaign = async (overrides: Record<string, unknown> = {}) => {
    const n = campaignsCreated.length;
    const res = await asAdmin(request(app).post(`${API}/admin/campaigns`)).send({
      name: `${runId} campaign ${n}`,
      slug: `${runId}-c${n}`,
      startsAt: iso(-2),
      endsAt: iso(10),
      ...overrides,
    });
    if (res.status === 201) campaignsCreated.push(res.body.data.campaign.id);
    return res;
  };

  const liveQuantityIds = async () => (await getLiveQuantityDeals()).map((d) => d.id);
  const liveSpendIds = async () => (await getLiveSpendDeals()).map((d) => d.id);

  // Take turns with the other deal suites: they share the global deal switches (see the helper).
  beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS);

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${runId}-admin@example.test`);
    customer = await createTestUser("USER", `${runId}-user@example.test`);

    for (const key of SETTING_KEYS) {
      original.set(key, (await prisma.storeSetting.findUnique({ where: { key } }))?.value ?? null);
    }

    const category = await prisma.category.create({
      data: { name: `${runId} category`, slug: `${runId}-category` },
    });
    categoryId = category.id;
    const make = async (suffix: string, price: number) => {
      const product = await prisma.product.create({
        data: {
          name: `${runId} ${suffix}`,
          slug: `${runId}-${suffix}`,
          sku: `${runId}-${suffix}-sku`,
          price,
          stockQuantity: 50,
        },
      });
      await prisma.productCategory.create({ data: { productId: product.id, categoryId } });
      return product.id;
    };
    productId = await make("one", 1000);
    secondProductId = await make("two", 500);
    cheapProductId = await make("cheap", 100);
  });

  afterEach(async () => {
    // Other suites ask for "the next boundary" across the whole table, so nothing of ours stays switched on
    // between tests (the same rule the sale suite follows).
    const mine = { name: { startsWith: runId } };
    await prisma.quantityDeal.updateMany({ where: mine, data: { isActive: false } });
    await prisma.spendDeal.updateMany({ where: mine, data: { isActive: false } });
    await prisma.sale.updateMany({ where: mine, data: { isActive: false } });
    await prisma.campaign.updateMany({
      where: { slug: { startsWith: runId } },
      data: { isActive: false },
    });
  });

  afterAll(async () => {
    try {
      await prisma.quantityDeal.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.spendDeal.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.campaign.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.productCategory.deleteMany({
        where: { productId: { in: [productId, secondProductId, cheapProductId] } },
      });
      await prisma.product.deleteMany({
        where: { id: { in: [productId, secondProductId, cheapProductId] } },
      });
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

  // ───────────────────────── Access ─────────────────────────

  describe("QA access", () => {
    it("refuses a signed-out visitor with 401 and a customer with 403", async () => {
      for (const path of ["/admin/quantity-deals", "/admin/spend-deals"]) {
        expect((await request(app).get(`${API}${path}`)).status).toBe(401);
        const res = await request(app).get(`${API}${path}`).set("Authorization", customer.bearer);
        expect(res.status).toBe(403);
      }
    });

    it("refuses a customer on every write", async () => {
      const asUser = (req: request.Test) => req.set("Authorization", customer.bearer);
      expect((await asUser(request(app).post(`${API}/admin/quantity-deals`)).send({})).status).toBe(
        403,
      );
      expect((await asUser(request(app).post(`${API}/admin/spend-deals`)).send({})).status).toBe(
        403,
      );
      expect((await asUser(request(app).delete(`${API}/admin/spend-deals/x`))).status).toBe(403);
    });
  });

  // ───────────────────────── Quantity deals ─────────────────────────

  describe("quantity deals: validation (QV)", () => {
    // Body-schema errors answer 422; rules the service checks (campaign, stored dates) answer 400.
    const bad = async (overrides: Record<string, unknown>, expected = 422) => {
      const res = await newQuantity({ name: `${runId} bad`, ...overrides });
      expect(res.status).toBe(expected);
      return res;
    };

    it("rejects a minimum below 2, a percentage above 90 and a zero value", async () => {
      await bad({ tiers: [{ minQuantity: 1, type: "PERCENTAGE", value: 10 }] });
      await bad({ tiers: [{ minQuantity: 3, type: "PERCENTAGE", value: 95 }] });
      await bad({ tiers: [{ minQuantity: 3, type: "FIXED_AMOUNT", value: 0 }] });
      await bad({ tiers: [{ minQuantity: 2.5, type: "PERCENTAGE", value: 10 }] });
    });

    it("rejects no tiers, too many tiers, a repeated minimum and a smaller discount at a higher tier", async () => {
      await bad({ tiers: [] });
      await bad({
        tiers: Array.from({ length: 11 }, (_, i) => ({
          minQuantity: i + 2,
          type: "PERCENTAGE",
          value: i + 1,
        })),
      });
      await bad({
        tiers: [
          { minQuantity: 3, type: "PERCENTAGE", value: 10 },
          { minQuantity: 3, type: "PERCENTAGE", value: 15 },
        ],
      });
      const res = await bad({
        tiers: [
          { minQuantity: 3, type: "PERCENTAGE", value: 20 },
          { minQuantity: 6, type: "PERCENTAGE", value: 10 },
        ],
      });
      expect(JSON.stringify(res.body)).toContain("smaller discount");
    });

    it("allows a higher tier of a different type (they cannot be compared)", async () => {
      const res = await newQuantity({
        tiers: [
          { minQuantity: 3, type: "PERCENTAGE", value: 20 },
          { minQuantity: 6, type: "FIXED_AMOUNT", value: 50 },
        ],
      });
      expect(res.status).toBe(201);
    });

    it("rejects no targets, a bad scope, a missing name, and an end before the start", async () => {
      await bad({ targets: {} });
      await bad({ scope: "EVERYTHING" });
      await bad({ name: "   " });
      await bad({ startsAt: iso(2), endsAt: iso(1) });
    });

    it("rejects an unknown campaign, and a window outside its campaign", async () => {
      await bad({ campaignId: "does-not-exist" }, 400);
      const campaign = await newCampaign({ startsAt: iso(-1), endsAt: iso(3) });
      expect(campaign.status).toBe(201);
      const campaignId = campaign.body.data.campaign.id;
      await bad({ campaignId, startsAt: iso(-3), endsAt: iso(2) }, 400);
      await bad({ campaignId, startsAt: iso(0), endsAt: iso(4) }, 400);
      const ok = await newQuantity({ campaignId, startsAt: iso(0), endsAt: iso(2) });
      expect(ok.status).toBe(201);
      expect(ok.body.data.quantityDeal.campaignId).toBe(campaignId);
    });
  });

  describe("quantity deals: create, edit, switch, archive, copy (QC, QS)", () => {
    it("QC1 creates a deal with tiers sorted and the reach counted", async () => {
      const res = await newQuantity({
        tiers: [
          { minQuantity: 6, type: "PERCENTAGE", value: 20 },
          { minQuantity: 3, type: "PERCENTAGE", value: 10 },
        ],
        targets: { categories: [categoryId] },
      });
      expect(res.status).toBe(201);
      const deal = res.body.data.quantityDeal;
      expect(deal.tiers.map((t: { minQuantity: number }) => t.minQuantity)).toEqual([3, 6]);
      expect(deal.affectedProductCount).toBeGreaterThanOrEqual(3);
      expect(deal.isActive).toBe(true);
      expect(deal.archivedAt).toBeNull();
    });

    it("QC2 lists and reads one, and answers 404 for an unknown id", async () => {
      const created = await newQuantity();
      const id = created.body.data.quantityDeal.id;
      const list = await asAdmin(request(app).get(`${API}/admin/quantity-deals`));
      expect(list.status).toBe(200);
      expect(list.body.data.quantityDeals.some((d: { id: string }) => d.id === id)).toBe(true);
      const one = await asAdmin(request(app).get(`${API}/admin/quantity-deals/${id}`));
      expect(one.body.data.quantityDeal.id).toBe(id);
      expect((await asAdmin(request(app).get(`${API}/admin/quantity-deals/nope`))).status).toBe(
        404,
      );
    });

    it("QC3 edits name, scope, tiers and window, and keeps the rest", async () => {
      const created = await newQuantity();
      const id = created.body.data.quantityDeal.id;
      const res = await asAdmin(request(app).put(`${API}/admin/quantity-deals/${id}`)).send({
        name: `${runId} renamed`,
        scope: "MIXED_GROUP",
        tiers: [{ minQuantity: 4, type: "FIXED_AMOUNT", value: 75 }],
      });
      expect(res.status).toBe(200);
      const deal = res.body.data.quantityDeal;
      expect(deal.name).toBe(`${runId} renamed`);
      expect(deal.scope).toBe("MIXED_GROUP");
      expect(deal.tiers).toEqual([{ minQuantity: 4, type: "FIXED_AMOUNT", value: 75 }]);
      expect(deal.targets).toEqual({ products: [productId] });
    });

    it("QC4 refuses an edit that ends the deal before its stored start", async () => {
      const created = await newQuantity({ startsAt: iso(-1), endsAt: iso(5) });
      const id = created.body.data.quantityDeal.id;
      const res = await asAdmin(request(app).put(`${API}/admin/quantity-deals/${id}`)).send({
        endsAt: iso(-2),
      });
      expect(res.status).toBe(400);
    });

    it("QS1 switches a deal off and on", async () => {
      const created = await newQuantity();
      const id = created.body.data.quantityDeal.id;
      const off = await asAdmin(
        request(app).patch(`${API}/admin/quantity-deals/${id}/switch`),
      ).send({
        isActive: false,
      });
      expect(off.body.data.quantityDeal.isActive).toBe(false);
      const on = await asAdmin(request(app).patch(`${API}/admin/quantity-deals/${id}/switch`)).send(
        {
          isActive: true,
        },
      );
      expect(on.body.data.quantityDeal.isActive).toBe(true);
      const bad = await asAdmin(
        request(app).patch(`${API}/admin/quantity-deals/${id}/switch`),
      ).send({
        isActive: "yes",
      });
      expect(bad.status).toBe(422);
      expect(
        (
          await asAdmin(request(app).patch(`${API}/admin/quantity-deals/nope/switch`)).send({
            isActive: true,
          })
        ).status,
      ).toBe(404);
    });

    it("QS2 archives, never deletes, and an archived deal stays in the list", async () => {
      const created = await newQuantity();
      const id = created.body.data.quantityDeal.id;
      const res = await asAdmin(request(app).delete(`${API}/admin/quantity-deals/${id}`));
      expect(res.status).toBe(200);
      const row = await prisma.quantityDeal.findUnique({ where: { id } });
      expect(row?.archivedAt).not.toBeNull();
      expect(row?.isActive).toBe(false);
      const one = await asAdmin(request(app).get(`${API}/admin/quantity-deals/${id}`));
      expect(one.body.data.quantityDeal.archivedAt).not.toBeNull();
      expect((await asAdmin(request(app).delete(`${API}/admin/quantity-deals/nope`))).status).toBe(
        404,
      );
    });

    it("QS3 copies a deal switched off, outside any campaign, with the new name", async () => {
      const campaign = await newCampaign();
      const created = await newQuantity({
        campaignId: campaign.body.data.campaign.id,
        startsAt: iso(-1),
        endsAt: iso(3),
      });
      const id = created.body.data.quantityDeal.id;
      const res = await asAdmin(request(app).post(`${API}/admin/quantity-deals/${id}/copy`)).send({
        name: `${runId} copy`,
      });
      expect(res.status).toBe(201);
      quantityCreated.push(res.body.data.quantityDeal.id);
      const copy = res.body.data.quantityDeal;
      expect(copy.name).toBe(`${runId} copy`);
      expect(copy.isActive).toBe(false);
      expect(copy.campaignId).toBeNull();
      expect(copy.tiers).toEqual(created.body.data.quantityDeal.tiers);
      expect(
        (await asAdmin(request(app).post(`${API}/admin/quantity-deals/${id}/copy`)).send({}))
          .status,
      ).toBe(422);
    });
  });

  describe("quantity deals: preview (QP)", () => {
    it("QP1 shows the price at each tier for every product reached", async () => {
      const res = await asAdmin(request(app).post(`${API}/admin/quantity-deals/preview`)).send({
        name: `${runId} preview`,
        scope: "SAME_PRODUCT",
        targets: { products: [productId, secondProductId] },
        tiers: [
          { minQuantity: 3, type: "PERCENTAGE", value: 10 },
          { minQuantity: 6, type: "PERCENTAGE", value: 20 },
        ],
        startsAt: iso(-1),
        endsAt: iso(5),
      });
      expect(res.status).toBe(200);
      const preview = res.body.data.preview;
      const one = preview.affectedProducts.find(
        (p: { productId: string }) => p.productId === productId,
      );
      expect(one.regularPrice).toBe(1000);
      expect(one.tierPrices).toEqual([
        { minQuantity: 3, unitPrice: 900 },
        { minQuantity: 6, unitPrice: 800 },
      ]);
      expect(one.saleIsLower).toBe(false);
      const two = preview.affectedProducts.find(
        (p: { productId: string }) => p.productId === secondProductId,
      );
      expect(two.tierPrices[1].unitPrice).toBe(400);
      expect(await prisma.quantityDeal.count({ where: { name: `${runId} preview` } })).toBe(0);
    });

    it("QP2 skips a product that no tier can price above zero, and warns", async () => {
      const res = await asAdmin(request(app).post(`${API}/admin/quantity-deals/preview`)).send({
        name: `${runId} preview skip`,
        scope: "SAME_PRODUCT",
        targets: { products: [cheapProductId] },
        tiers: [{ minQuantity: 2, type: "FIXED_AMOUNT", value: 150 }],
        startsAt: iso(-1),
      });
      const preview = res.body.data.preview;
      expect(preview.affectedProducts).toEqual([]);
      expect(preview.skippedProducts).toEqual([
        expect.objectContaining({ productId: cheapProductId, reason: "zero_or_below" }),
      ]);
      expect(preview.warnings.join(" ")).toContain("skipped");
    });

    it("QP3 warns when the switch is off and flags a live sale that is already cheaper", async () => {
      await setSwitch("quantityDeals", false);
      await setSwitch("timedSales", true);
      const sale = await asAdmin(request(app).post(`${API}/admin/sales`)).send({
        name: `${runId} cheaper sale`,
        discountType: "PERCENTAGE",
        value: 50,
        targets: { products: [productId] },
        startsAt: iso(-1),
        endsAt: iso(5),
      });
      expect(sale.status).toBe(201);
      const res = await asAdmin(request(app).post(`${API}/admin/quantity-deals/preview`)).send({
        name: `${runId} preview sale`,
        scope: "SAME_PRODUCT",
        targets: { products: [productId] },
        tiers: [{ minQuantity: 3, type: "PERCENTAGE", value: 10 }],
        startsAt: iso(-1),
      });
      const preview = res.body.data.preview;
      expect(preview.affectedProducts[0].saleIsLower).toBe(true);
      expect(preview.warnings.join(" ")).toContain("switch is off");
      expect(preview.warnings.join(" ")).toContain("already cheaper");
      await prisma.sale.update({
        where: { id: sale.body.data.sale.id },
        data: { isActive: false },
      });
    });

    it("QP4 lists other live quantity deals on the same products", async () => {
      await setSwitch("quantityDeals", true);
      const other = await newQuantity({ name: `${runId} other live` });
      const res = await asAdmin(request(app).post(`${API}/admin/quantity-deals/preview`)).send({
        name: `${runId} preview overlap`,
        scope: "SAME_PRODUCT",
        targets: { products: [productId] },
        tiers: [{ minQuantity: 3, type: "PERCENTAGE", value: 10 }],
        startsAt: iso(-1),
      });
      const ids = res.body.data.preview.overlappingDeals.map((d: { dealId: string }) => d.dealId);
      expect(ids).toContain(other.body.data.quantityDeal.id);
    });
  });

  // ───────────────────────── Live rules, quantity ─────────────────────────

  describe("quantity deals: is it live (QL, §3)", () => {
    it("QL1 needs the type switch, the deal switch, the window and no archive", async () => {
      await setSwitch("quantityDeals", true);
      const live = await newQuantity();
      const id = live.body.data.quantityDeal.id;
      expect(await liveQuantityIds()).toContain(id);

      await setSwitch("quantityDeals", false);
      expect(await liveQuantityIds()).not.toContain(id);
      await setSwitch("quantityDeals", true);
      expect(await liveQuantityIds()).toContain(id);

      await asAdmin(request(app).patch(`${API}/admin/quantity-deals/${id}/switch`)).send({
        isActive: false,
      });
      expect(await liveQuantityIds()).not.toContain(id);
      await asAdmin(request(app).patch(`${API}/admin/quantity-deals/${id}/switch`)).send({
        isActive: true,
      });
      expect(await liveQuantityIds()).toContain(id);

      await asAdmin(request(app).delete(`${API}/admin/quantity-deals/${id}`));
      expect(await liveQuantityIds()).not.toContain(id);
    });

    it("QL2 includes its start and excludes its end", async () => {
      await setSwitch("quantityDeals", true);
      const future = await newQuantity({ startsAt: iso(1), endsAt: iso(3) });
      const past = await newQuantity({ startsAt: iso(-3), endsAt: iso(-1) });
      const open = await newQuantity({ startsAt: iso(-3), endsAt: null });
      const ids = await liveQuantityIds();
      expect(ids).not.toContain(future.body.data.quantityDeal.id);
      expect(ids).not.toContain(past.body.data.quantityDeal.id);
      expect(ids).toContain(open.body.data.quantityDeal.id);

      const now = new Date();
      const startsNow = await prisma.quantityDeal.create({
        data: {
          name: `${runId} edge`,
          scope: "SAME_PRODUCT",
          targets: { products: [productId] },
          tiers: [{ minQuantity: 2, type: "PERCENTAGE", value: 10 }],
          startsAt: now,
          endsAt: new Date(now.getTime() + 60_000),
        },
      });
      const edge = await getLiveQuantityDeals(now);
      expect(edge.map((d) => d.id)).toContain(startsNow.id);
      const atEnd = await getLiveQuantityDeals(new Date(now.getTime() + 60_000));
      expect(atEnd.map((d) => d.id)).not.toContain(startsNow.id);
    });

    it("QL3 needs its campaign on and inside its window", async () => {
      await setSwitch("quantityDeals", true);
      const campaign = await newCampaign({ startsAt: iso(-2), endsAt: iso(4) });
      const campaignId = campaign.body.data.campaign.id;
      const deal = await newQuantity({ campaignId, startsAt: iso(-1), endsAt: iso(2) });
      const id = deal.body.data.quantityDeal.id;
      expect(await liveQuantityIds()).toContain(id);

      await asAdmin(request(app).patch(`${API}/admin/campaigns/${campaignId}/switch`)).send({
        isActive: false,
      });
      expect(await liveQuantityIds()).not.toContain(id);
      await asAdmin(request(app).patch(`${API}/admin/campaigns/${campaignId}/switch`)).send({
        isActive: true,
      });
      expect(await liveQuantityIds()).toContain(id);

      // The campaign's window is checked too, not only the deal's own.
      await prisma.campaign.update({
        where: { id: campaignId },
        data: { endsAt: new Date(Date.now() - 1000) },
      });
      expect(await liveQuantityIds()).not.toContain(id);
    });

    it("QL4 gives a live deal's targets with subcategories expanded, and sorted tiers", async () => {
      await setSwitch("quantityDeals", true);
      const sub = await prisma.category.create({
        data: { name: `${runId} sub`, slug: `${runId}-sub`, parentId: categoryId },
      });
      try {
        const deal = await newQuantity({
          targets: { categories: [categoryId] },
          tiers: [
            { minQuantity: 6, type: "PERCENTAGE", value: 20 },
            { minQuantity: 3, type: "PERCENTAGE", value: 10 },
          ],
        });
        const live = (await getLiveQuantityDeals()).find(
          (d) => d.id === deal.body.data.quantityDeal.id,
        );
        expect(live?.targets.categories).toEqual(expect.arrayContaining([categoryId, sub.id]));
        expect(live?.tiers.map((t) => t.minQuantity)).toEqual([3, 6]);
      } finally {
        await prisma.quantityDeal.deleteMany({ where: { name: { startsWith: runId } } });
        quantityCreated.length = 0;
        await prisma.category.delete({ where: { id: sub.id } });
      }
    });

    it("QL5 skips a deal whose stored tiers are malformed instead of pricing wrongly", async () => {
      await setSwitch("quantityDeals", true);
      const broken = await prisma.quantityDeal.create({
        data: {
          name: `${runId} broken`,
          scope: "SAME_PRODUCT",
          targets: { products: [productId] },
          tiers: [{ minQuantity: 1, type: "PERCENTAGE", value: 10 }],
          startsAt: new Date(Date.now() - DAY),
        },
      });
      expect(await liveQuantityIds()).not.toContain(broken.id);
    });
  });

  // ───────────────────────── Spend and save ─────────────────────────

  describe("spend and save: validation (SV)", () => {
    const bad = async (overrides: Record<string, unknown>, expected = 422) => {
      const res = await newSpend({ name: `${runId} bad`, ...overrides });
      expect(res.status).toBe(expected);
      return res;
    };

    it("rejects a zero minimum, a zero value, a percentage above 90 or below 1", async () => {
      await bad({ minimum: 0 });
      await bad({ value: 0 });
      await bad({ discountType: "PERCENTAGE", value: 95 });
      await bad({ discountType: "PERCENTAGE", value: 0.5 });
    });

    it("rejects a maximum on a fixed amount, and a zero maximum", async () => {
      const res = await bad({ discountType: "FIXED_AMOUNT", value: 100, maximum: 500 });
      expect(JSON.stringify(res.body)).toContain("maximum");
      await bad({ discountType: "PERCENTAGE", value: 10, maximum: 0 });
    });

    it("rejects a bad type, a missing name, and an end before the start", async () => {
      await bad({ discountType: "HALF" });
      await bad({ name: " " });
      await bad({ startsAt: iso(2), endsAt: iso(1) });
    });

    it("rejects a window outside its campaign", async () => {
      const campaign = await newCampaign({ startsAt: iso(-1), endsAt: iso(3) });
      const campaignId = campaign.body.data.campaign.id;
      await bad({ campaignId, startsAt: iso(0), endsAt: iso(4) }, 400);
      const ok = await newSpend({ campaignId, startsAt: iso(0), endsAt: iso(2) });
      expect(ok.status).toBe(201);
    });
  });

  describe("spend and save: create, edit, switch, archive, copy (SC, SS)", () => {
    it("SC1 creates a percentage deal with a cap and reads it back", async () => {
      const res = await newSpend({
        discountType: "PERCENTAGE",
        value: 10,
        maximum: 500,
        minimum: 2500,
      });
      expect(res.status).toBe(201);
      const deal = res.body.data.spendDeal;
      expect(deal).toMatchObject({
        minimum: 2500,
        discountType: "PERCENTAGE",
        value: 10,
        maximum: 500,
        isActive: true,
      });
      const one = await asAdmin(request(app).get(`${API}/admin/spend-deals/${deal.id}`));
      expect(one.body.data.spendDeal.id).toBe(deal.id);
      const list = await asAdmin(request(app).get(`${API}/admin/spend-deals`));
      expect(list.body.data.spendDeals.some((d: { id: string }) => d.id === deal.id)).toBe(true);
      expect((await asAdmin(request(app).get(`${API}/admin/spend-deals/nope`))).status).toBe(404);
    });

    it("SC2 edits the saving and refuses a result that no longer makes sense", async () => {
      const created = await newSpend({ discountType: "PERCENTAGE", value: 10, maximum: 500 });
      const id = created.body.data.spendDeal.id;
      const ok = await asAdmin(request(app).put(`${API}/admin/spend-deals/${id}`)).send({
        value: 15,
        minimum: 4000,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.data.spendDeal).toMatchObject({ value: 15, minimum: 4000, maximum: 500 });

      // Switching to a fixed amount while the cap stays would leave a cap on a fixed deal.
      const clash = await asAdmin(request(app).put(`${API}/admin/spend-deals/${id}`)).send({
        discountType: "FIXED_AMOUNT",
        value: 100,
      });
      expect(clash.status).toBe(400);
      const cleared = await asAdmin(request(app).put(`${API}/admin/spend-deals/${id}`)).send({
        discountType: "FIXED_AMOUNT",
        value: 100,
        maximum: null,
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body.data.spendDeal.maximum).toBeNull();

      // A percentage must stay in 1–90 after a type change too.
      const tooBig = await asAdmin(request(app).put(`${API}/admin/spend-deals/${id}`)).send({
        discountType: "PERCENTAGE",
        value: 100,
      });
      expect(tooBig.status).toBe(400);
    });

    it("SS1 switches, archives (never deletes) and copies off and outside any campaign", async () => {
      const created = await newSpend();
      const id = created.body.data.spendDeal.id;
      const off = await asAdmin(request(app).patch(`${API}/admin/spend-deals/${id}/switch`)).send({
        isActive: false,
      });
      expect(off.body.data.spendDeal.isActive).toBe(false);
      const copy = await asAdmin(request(app).post(`${API}/admin/spend-deals/${id}/copy`)).send({
        name: `${runId} sd copy`,
      });
      expect(copy.status).toBe(201);
      spendCreated.push(copy.body.data.spendDeal.id);
      expect(copy.body.data.spendDeal).toMatchObject({
        name: `${runId} sd copy`,
        isActive: false,
        campaignId: null,
        minimum: 3000,
        value: 200,
      });
      const archived = await asAdmin(request(app).delete(`${API}/admin/spend-deals/${id}`));
      expect(archived.status).toBe(200);
      const row = await prisma.spendDeal.findUnique({ where: { id } });
      expect(row?.archivedAt).not.toBeNull();
      expect((await asAdmin(request(app).delete(`${API}/admin/spend-deals/nope`))).status).toBe(
        404,
      );
      expect(
        (
          await asAdmin(request(app).patch(`${API}/admin/spend-deals/nope/switch`)).send({
            isActive: true,
          })
        ).status,
      ).toBe(404);
    });
  });

  describe("spend and save: preview (SP)", () => {
    it("SP1 shows the saving at 1×, 2× and 5× the minimum", async () => {
      await setSwitch("spendAndSave", true);
      const res = await asAdmin(request(app).post(`${API}/admin/spend-deals/preview`)).send({
        name: `${runId} sp preview`,
        minimum: 1000,
        discountType: "PERCENTAGE",
        value: 10,
        maximum: 150,
        startsAt: iso(-1),
      });
      expect(res.status).toBe(200);
      const preview = res.body.data.preview;
      expect(preview.examples.map((e: { fullPriceTotal: number }) => e.fullPriceTotal)).toEqual([
        1000, 2000, 5000,
      ]);
      expect(preview.examples.map((e: { saving: number }) => e.saving)).toEqual([100, 150, 150]);
      expect(await prisma.spendDeal.count({ where: { name: `${runId} sp preview` } })).toBe(0);
    });

    it("SP2 compares with the best other live deal and warns when this one rarely wins", async () => {
      await setSwitch("spendAndSave", true);
      const other = await newSpend({
        name: `${runId} sd big`,
        minimum: 500,
        discountType: "FIXED_AMOUNT",
        value: 400,
      });
      const res = await asAdmin(request(app).post(`${API}/admin/spend-deals/preview`)).send({
        name: `${runId} sp small`,
        minimum: 1000,
        discountType: "FIXED_AMOUNT",
        value: 100,
        startsAt: iso(-1),
      });
      const preview = res.body.data.preview;
      expect(preview.examples[0]).toMatchObject({
        saving: 100,
        bestOtherSaving: 400,
        bestOtherName: other.body.data.spendDeal.name,
        wins: false,
      });
      expect(preview.overlappingDeals.map((d: { dealId: string }) => d.dealId)).toContain(
        other.body.data.spendDeal.id,
      );
      expect(preview.warnings.join(" ")).toContain("Another live deal saves more");
    });

    it("SP3 warns when the switch is off and when the fixed saving swallows the minimum", async () => {
      await setSwitch("spendAndSave", false);
      const res = await asAdmin(request(app).post(`${API}/admin/spend-deals/preview`)).send({
        name: `${runId} sp whole`,
        minimum: 500,
        discountType: "FIXED_AMOUNT",
        value: 600,
        startsAt: iso(-1),
      });
      const warnings = res.body.data.preview.warnings.join(" ");
      expect(warnings).toContain("switch is off");
      expect(warnings).toContain("pay nothing");
    });
  });

  describe("spend and save: is it live (SL, §3)", () => {
    it("SL1 needs the type switch, the deal switch, the window, no archive and a live campaign", async () => {
      await setSwitch("spendAndSave", true);
      const deal = await newSpend();
      const id = deal.body.data.spendDeal.id;
      expect(await liveSpendIds()).toContain(id);

      await setSwitch("spendAndSave", false);
      expect(await liveSpendIds()).not.toContain(id);
      await setSwitch("spendAndSave", true);

      await asAdmin(request(app).patch(`${API}/admin/spend-deals/${id}/switch`)).send({
        isActive: false,
      });
      expect(await liveSpendIds()).not.toContain(id);
      await asAdmin(request(app).patch(`${API}/admin/spend-deals/${id}/switch`)).send({
        isActive: true,
      });
      expect(await liveSpendIds()).toContain(id);

      const future = await newSpend({ startsAt: iso(1), endsAt: iso(2) });
      const past = await newSpend({ startsAt: iso(-3), endsAt: iso(-1) });
      const ids = await liveSpendIds();
      expect(ids).not.toContain(future.body.data.spendDeal.id);
      expect(ids).not.toContain(past.body.data.spendDeal.id);

      const campaign = await newCampaign({ startsAt: iso(-2), endsAt: iso(4) });
      const campaignId = campaign.body.data.campaign.id;
      const inCampaign = await newSpend({ campaignId, startsAt: iso(-1), endsAt: iso(2) });
      const campaignDealId = inCampaign.body.data.spendDeal.id;
      expect(await liveSpendIds()).toContain(campaignDealId);
      await asAdmin(request(app).patch(`${API}/admin/campaigns/${campaignId}/switch`)).send({
        isActive: false,
      });
      expect(await liveSpendIds()).not.toContain(campaignDealId);

      await asAdmin(request(app).delete(`${API}/admin/spend-deals/${id}`));
      expect(await liveSpendIds()).not.toContain(id);
    });

    it("SL2 reads the money amounts as numbers", async () => {
      await setSwitch("spendAndSave", true);
      const deal = await newSpend({
        discountType: "PERCENTAGE",
        value: 12.5,
        maximum: 750,
        minimum: 1999.5,
      });
      // 12.5 is a valid percentage here; the engine floors the saving to whole rupees.
      expect(deal.status).toBe(201);
      const live = (await getLiveSpendDeals()).find((d) => d.id === deal.body.data.spendDeal.id);
      expect(live).toMatchObject({ value: 12.5, maximum: 750, minimum: 1999.5 });
    });
  });

  // ───────────────────────── Boundaries and switches off ─────────────────────────

  describe("boundaries (B)", () => {
    it("B1 the next boundary counts quantity-deal and spend-deal starts and ends", async () => {
      const startsAt = new Date(Date.now() + 40 * DAY);
      const endsAt = new Date(Date.now() + 41 * DAY);
      const q = await prisma.quantityDeal.create({
        data: {
          name: `${runId} boundary q`,
          scope: "SAME_PRODUCT",
          targets: { products: [productId] },
          tiers: [{ minQuantity: 2, type: "PERCENTAGE", value: 10 }],
          startsAt,
          endsAt,
        },
      });
      const after = new Date(startsAt.getTime() - 1000);
      const next = await findNextBoundary(after);
      expect(next?.getTime()).toBeLessThanOrEqual(startsAt.getTime());
      await prisma.quantityDeal.update({ where: { id: q.id }, data: { isActive: false } });

      const s = await prisma.spendDeal.create({
        data: {
          name: `${runId} boundary s`,
          minimum: 1000,
          value: 100,
          startsAt: new Date(Date.now() + 50 * DAY),
          endsAt: new Date(Date.now() + 52 * DAY),
        },
      });
      const sAfter = new Date(s.startsAt.getTime() - 1000);
      const sNext = await findNextBoundary(sAfter);
      expect(sNext?.getTime()).toBeLessThanOrEqual(s.startsAt.getTime());
      const afterStart = await findNextBoundary(s.startsAt);
      expect(afterStart === null || afterStart.getTime() >= s.startsAt.getTime()).toBe(true);
      await prisma.spendDeal.update({ where: { id: s.id }, data: { isActive: false } });
    });
  });

  describe("X everything switched off", () => {
    it("X1 with both type switches off no deal is live, whatever its own switch says", async () => {
      await setSwitch("quantityDeals", false);
      await setSwitch("spendAndSave", false);
      await newQuantity();
      await newSpend();
      expect(await getLiveQuantityDeals()).toEqual([]);
      expect(await getLiveSpendDeals()).toEqual([]);
    });
  });
});
