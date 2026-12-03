/**
 * Spec 057 phase 1 — the admin and public HTTP surface, against a real database.
 *
 * Complements `campaign-sale.db.test.ts` (service level) by driving the real routers:
 * admin campaigns (C1–C10), admin sales (S1–S18), switches and public reads (F1–F9),
 * product reads (PR1–PR5) and web-order pricing (O1–O5).
 *
 * Routers are mounted into a small test app (no cron jobs, no CSRF/signing). Local test
 * database only (`describeDb`); no mailer, XPay or Cloudinary.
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
announceSkippedDbSuite("campaign-sale-api.db");

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { default: productRoutes } = await import("@routes/product.routes.js");
const { createOrder } = await import("@services/order.service.js");
const { clearPublicCacheOnWrite, invalidatePublicCache } = await import("@utils/public-cache.js");
const { refreshListingPrices } = await import("@services/listing-price.service.js");

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
// Same write-clears-cache rule as the real app (src/app.ts), so reads see each change.
app.use(clearPublicCacheOnWrite(API));
app.use(API, productRoutes);
app.use(`${API}/admin`, adminRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

describeDb("Campaign and sale HTTP API (spec 057 phase 1)", () => {
  const runId = `sapi${Date.now().toString(36)}`;
  let admin: TestUser;
  let customer: TestUser;
  let categoryId = "";
  let subCategoryId = "";
  let productId = "";
  let productSlug = "";
  let subProductId = "";
  let variantId = "";
  let brandId = "";
  let brandProductId = "";
  let brandProductSlug = "";
  let variantProductId = "";
  let variantProductSlug = "";
  let originalTimedSales: string | null = null;
  const salesCreated: string[] = [];
  const campaignsCreated: string[] = [];

  const asAdmin = (req: request.Test) => req.set("Authorization", admin.bearer);

  const setTimedSales = async (enabled: boolean) => {
    const res = await asAdmin(request(app).patch(`${API}/admin/features/timedSales`)).send({
      enabled,
    });
    expect(res.status).toBe(200);
  };

  const newSale = async (overrides: Record<string, unknown> = {}) => {
    const res = await asAdmin(request(app).post(`${API}/admin/sales`)).send({
      name: `${runId} sale ${salesCreated.length}`,
      discountType: "PERCENTAGE",
      value: 20,
      targets: { categories: [categoryId] },
      startsAt: iso(-1),
      endsAt: iso(5),
      ...overrides,
    });
    if (res.status === 201) salesCreated.push(res.body.data.sale.id);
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

  const getProduct = async (id: string) =>
    (await request(app).get(`${API}/products/${id}`)).body.data;

  // Take turns with the other deal suites: they share the global deal switches (see the helper).
  beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS);

  beforeAll(async () => {
    await DatabaseClient.connect();
    admin = await createTestUser("ADMIN", `${runId}-admin@example.test`);
    customer = await createTestUser("USER", `${runId}-user@example.test`);

    const setting = await prisma.storeSetting.findUnique({
      where: { key: "feature.timed_sales" },
    });
    originalTimedSales = setting?.value ?? null;

    const category = await prisma.category.create({
      data: { name: `${runId} category`, slug: `${runId}-category` },
    });
    categoryId = category.id;
    const sub = await prisma.category.create({
      data: { name: `${runId} sub`, slug: `${runId}-sub`, parentId: categoryId },
    });
    subCategoryId = sub.id;

    const product = await prisma.product.create({
      data: {
        name: `${runId} product`,
        slug: `${runId}-product`,
        sku: `${runId}-sku`,
        price: 1000,
        stockQuantity: 50,
      },
    });
    productId = product.id;
    productSlug = product.slug;
    await prisma.productCategory.create({ data: { productId, categoryId } });

    const subProduct = await prisma.product.create({
      data: {
        name: `${runId} sub product`,
        slug: `${runId}-sub-product`,
        sku: `${runId}-sub-sku`,
        price: 500,
        stockQuantity: 50,
      },
    });
    subProductId = subProduct.id;
    await prisma.productCategory.create({
      data: { productId: subProductId, categoryId: subCategoryId },
    });

    const variantProduct = await prisma.product.create({
      data: {
        name: `${runId} variant product`,
        slug: `${runId}-variant-product`,
        sku: `${runId}-var-sku`,
        price: 800,
        stockQuantity: 50,
      },
    });
    variantProductId = variantProduct.id;
    variantProductSlug = variantProduct.slug;
    await prisma.productCategory.create({
      data: { productId: variantProductId, categoryId },
    });
    const variant = await prisma.productVariant.create({
      data: {
        productId: variantProductId,
        sku: `${runId}-var-1`,
        name: "Large",
        price: 600,
        stockQuantity: 20,
        attributes: JSON.stringify({ Size: "Large" }),
      },
    });
    variantId = variant.id;

    const brand = await prisma.brand.create({
      data: { name: `${runId} brand`, nameKey: `${runId} brand`, slug: `${runId}-brand` },
    });
    brandId = brand.id;
    const brandProduct = await prisma.product.create({
      data: {
        name: `${runId} brand product`,
        slug: `${runId}-brand-product`,
        sku: `${runId}-brand-sku`,
        price: 400,
        stockQuantity: 50,
        brandId,
      },
    });
    brandProductId = brandProduct.id;
    brandProductSlug = brandProduct.slug;
  });

  afterEach(async () => {
    // Every case starts from "feature on, no sales" unless it says otherwise.
    await prisma.sale.updateMany({
      where: { id: { in: salesCreated } },
      data: { isActive: false },
    });
    // Campaigns too: the deal-boundary suite asks for the next boundary across the whole table, so a campaign left
    // on here would pre-empt the ones it creates when the two suites run side by side.
    await prisma.campaign.updateMany({
      where: { id: { in: campaignsCreated } },
      data: { isActive: false },
    });
    await refreshListingPrices();
  });

  afterAll(async () => {
    try {
      const orderItems = await prisma.orderItem.findMany({
        where: {
          productId: { in: [productId, subProductId, variantProductId, brandProductId] },
        },
        select: { orderId: true },
      });
      const orderIds = [...new Set(orderItems.map((i) => i.orderId))];
      if (orderIds.length > 0) {
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.emailLog.deleteMany({ where: { email: { startsWith: runId } } });
      await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.campaign.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.productVariant.deleteMany({ where: { productId: variantProductId } });
      await prisma.productCategory.deleteMany({
        where: { productId: { in: [productId, subProductId, variantProductId] } },
      });
      await prisma.product.deleteMany({
        where: { id: { in: [productId, subProductId, variantProductId, brandProductId] } },
      });
      await prisma.brand.deleteMany({ where: { id: brandId } });
      await prisma.category.deleteMany({ where: { id: subCategoryId } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
      await prisma.user.deleteMany({ where: { email: { startsWith: runId } } });
      if (originalTimedSales === null) {
        await prisma.storeSetting.deleteMany({ where: { key: "feature.timed_sales" } });
      } else {
        await prisma.storeSetting.update({
          where: { key: "feature.timed_sales" },
          data: { value: originalTimedSales },
        });
      }
      clearStoreSettingsCache();
    } finally {
      await DatabaseClient.disconnect();
      await releaseDealStateLock();
    }
  });

  // ───────────────────────── Access ─────────────────────────

  describe("C10 access", () => {
    it("refuses a signed-out visitor with 401 and a customer with 403", async () => {
      expect((await request(app).get(`${API}/admin/campaigns`)).status).toBe(401);
      expect((await request(app).get(`${API}/admin/sales`)).status).toBe(401);
      const asUser = (path: string) =>
        request(app).get(`${API}${path}`).set("Authorization", customer.bearer);
      expect((await asUser("/admin/campaigns")).status).toBe(403);
      expect((await asUser("/admin/sales")).status).toBe(403);
    });
  });

  // ───────────────────────── Campaigns ─────────────────────────

  describe("campaigns (C1–C9)", () => {
    it("C1 creates a campaign with no sales", async () => {
      const res = await newCampaign();
      expect(res.status).toBe(201);
      expect(res.body.data.campaign.saleCount).toBe(0);
    });

    it("C2 refuses a duplicate slug with 409", async () => {
      const first = await newCampaign();
      const res = await newCampaign({ slug: first.body.data.campaign.slug });
      expect(res.status).toBe(409);
    });

    it("C3 refuses reserved storefront slugs with 400", async () => {
      for (const slug of [
        "products",
        "cart",
        "about",
        "login",
        "register",
        "faq",
        "track-order",
        "bulk-order",
        "sitemap",
        "admin",
      ]) {
        const res = await newCampaign({ slug });
        expect({ slug, status: res.status }).toEqual({ slug, status: 400 });
        expect(res.body.message).toMatch(/reserved storefront route/i);
      }
    });

    it("C3b refuses a reserved slug case-insensitively only if the slug rule allows it", async () => {
      // The slug pattern is lowercase-only, so mixed case is refused by validation instead.
      const res = await newCampaign({ slug: "About" });
      expect(res.status).toBe(422);
    });

    it("C4 refuses an end date before the start date", async () => {
      const res = await newCampaign({ startsAt: iso(5), endsAt: iso(1), slug: `${runId}-c4` });
      expect([400, 422]).toContain(res.status);
      expect(JSON.stringify(res.body)).toMatch(/End date must be after start date/);
    });

    it("C5 updates presentation fields", async () => {
      const created = await newCampaign();
      const id = created.body.data.campaign.id;
      const res = await asAdmin(request(app).put(`${API}/admin/campaigns/${id}`)).send({
        title: "Back to School",
        intro: "Save on stationery",
        bannerText: "Up to 30% off",
        heroColor: "#0f766e",
        showOnHomepage: true,
        seoTitle: "SEO title",
        seoDescription: "SEO description",
      });
      expect(res.status).toBe(200);
      expect(res.body.data.campaign).toMatchObject({
        title: "Back to School",
        intro: "Save on stationery",
        bannerText: "Up to 30% off",
        showOnHomepage: true,
        seoTitle: "SEO title",
      });
    });

    it("C6 refuses an end date before the stored start when only the end changes", async () => {
      const created = await newCampaign({ startsAt: iso(2), endsAt: iso(9) });
      const id = created.body.data.campaign.id;
      const res = await asAdmin(request(app).put(`${API}/admin/campaigns/${id}`)).send({
        endsAt: iso(-3),
      });
      expect(res.status).toBe(400);
    });

    it("C7 switching a campaign off stops its sales being live", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign()).body.data.campaign;
      const sale = (await newSale({ campaignId: campaign.id })).body.data.sale;
      expect((await getProduct(productId)).salePrice).toBe(800);

      const off = await asAdmin(
        request(app).patch(`${API}/admin/campaigns/${campaign.id}/switch`),
      ).send({ isActive: false });
      expect(off.status).toBe(200);
      expect(off.body.data.campaign.isActive).toBe(false);
      expect((await getProduct(productId)).salePrice).toBeNull();
      expect(sale.id).toBeTruthy();
    });

    it("C8 archives a campaign: off, archivedAt set, gone from public reads", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign({ showOnHomepage: true })).body.data.campaign;
      expect((await request(app).get(`${API}/campaigns/slug/${campaign.slug}`)).status).toBe(200);

      const res = await asAdmin(request(app).delete(`${API}/admin/campaigns/${campaign.id}`));
      expect(res.status).toBe(200);

      const read = await asAdmin(request(app).get(`${API}/admin/campaigns/${campaign.id}`));
      expect(read.body.data.campaign.isActive).toBe(false);
      expect(read.body.data.campaign.archivedAt).toBeTruthy();
      expect((await request(app).get(`${API}/campaigns/slug/${campaign.slug}`)).status).toBe(404);
    });

    it("C9 copies a campaign inactive and off the homepage", async () => {
      const source = (await newCampaign({ showOnHomepage: true })).body.data.campaign;
      const n = campaignsCreated.length;
      const res = await asAdmin(request(app).post(`${API}/admin/campaigns/${source.id}/copy`)).send(
        { name: `${runId} copy ${n}`, slug: `${runId}-copy${n}` },
      );
      expect(res.status).toBe(201);
      campaignsCreated.push(res.body.data.campaign.id);
      expect(res.body.data.campaign.isActive).toBe(false);
      expect(res.body.data.campaign.showOnHomepage).toBe(false);
    });
  });

  // ───────────────────────── Sales ─────────────────────────

  describe("sales (S1–S18)", () => {
    it("S1 counts affected products, including subcategories", async () => {
      const res = await newSale({ targets: { categories: [categoryId] } });
      expect(res.status).toBe(201);
      // product + variant product in the category, sub product in the subcategory
      expect(res.body.data.sale.affectedProductCount).toBe(3);
    });

    it("S2 creates a fixed-amount sale on products", async () => {
      const res = await newSale({
        discountType: "FIXED_AMOUNT",
        value: 125,
        targets: { products: [productId] },
      });
      expect(res.status).toBe(201);
      expect(res.body.data.sale.affectedProductCount).toBe(1);
    });

    it("S3 refuses empty targets", async () => {
      const res = await newSale({ targets: {} });
      expect(res.status).toBe(422);
      expect(JSON.stringify(res.body)).toMatch(/At least one target/);
    });

    it("S4 refuses a percentage of 0 or 91", async () => {
      expect((await newSale({ value: 0 })).status).toBe(422);
      expect((await newSale({ value: 91 })).status).toBe(422);
    });

    it("S5 refuses a negative or zero fixed amount", async () => {
      expect((await newSale({ discountType: "FIXED_AMOUNT", value: -5 })).status).toBe(422);
      expect((await newSale({ discountType: "FIXED_AMOUNT", value: 0 })).status).toBe(422);
    });

    it("S6 refuses an end before the start", async () => {
      const res = await newSale({ startsAt: iso(3), endsAt: iso(1) });
      expect(res.status).toBe(422);
    });

    it("S7 refuses a sale that starts before its campaign", async () => {
      const campaign = (await newCampaign({ startsAt: iso(0), endsAt: iso(10) })).body.data
        .campaign;
      const res = await newSale({ campaignId: campaign.id, startsAt: iso(-3), endsAt: iso(5) });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Sale starts before its campaign starts");
    });

    it("S8 refuses a sale that ends after its campaign", async () => {
      const campaign = (await newCampaign({ startsAt: iso(-1), endsAt: iso(4) })).body.data
        .campaign;
      const res = await newSale({ campaignId: campaign.id, startsAt: iso(0), endsAt: iso(9) });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Sale ends after its campaign ends");
    });

    it("S9 refuses to add a sale to an inactive campaign", async () => {
      const campaign = (await newCampaign()).body.data.campaign;
      await asAdmin(request(app).patch(`${API}/admin/campaigns/${campaign.id}/switch`)).send({
        isActive: false,
      });
      const res = await newSale({ campaignId: campaign.id, startsAt: iso(0), endsAt: iso(3) });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Cannot add a sale to an inactive campaign");
    });

    it("S10 + S11 updates a sale and removes it from its campaign", async () => {
      const campaign = (await newCampaign()).body.data.campaign;
      const sale = (await newSale({ campaignId: campaign.id, startsAt: iso(0), endsAt: iso(5) }))
        .body.data.sale;
      const updated = await asAdmin(request(app).put(`${API}/admin/sales/${sale.id}`)).send({
        value: 30,
        name: `${runId} renamed`,
        targets: { products: [productId] },
      });
      expect(updated.status).toBe(200);
      expect(updated.body.data.sale).toMatchObject({ value: 30, name: `${runId} renamed` });
      expect(updated.body.data.sale.targets.products).toEqual([productId]);

      const detached = await asAdmin(request(app).put(`${API}/admin/sales/${sale.id}`)).send({
        campaignId: null,
      });
      expect(detached.status).toBe(200);
      expect(detached.body.data.sale.campaignId).toBeNull();
    });

    it("S12 copies a sale inactive and outside any campaign", async () => {
      const campaign = (await newCampaign()).body.data.campaign;
      const sale = (await newSale({ campaignId: campaign.id, startsAt: iso(0), endsAt: iso(5) }))
        .body.data.sale;
      const res = await asAdmin(request(app).post(`${API}/admin/sales/${sale.id}/copy`)).send({
        name: `${runId} sale copy`,
      });
      expect(res.status).toBe(201);
      salesCreated.push(res.body.data.sale.id);
      expect(res.body.data.sale.isActive).toBe(false);
      expect(res.body.data.sale.campaignId).toBeNull();
    });

    it("S13 switching a sale off stops it pricing", async () => {
      await setTimedSales(true);
      const sale = (await newSale()).body.data.sale;
      expect((await getProduct(productId)).salePrice).toBe(800);
      const res = await asAdmin(request(app).patch(`${API}/admin/sales/${sale.id}/switch`)).send({
        isActive: false,
      });
      expect(res.status).toBe(200);
      expect((await getProduct(productId)).salePrice).toBeNull();
    });

    it("S14 archives a sale", async () => {
      const sale = (await newSale()).body.data.sale;
      const res = await asAdmin(request(app).delete(`${API}/admin/sales/${sale.id}`));
      expect(res.status).toBe(200);
      const read = await asAdmin(request(app).get(`${API}/admin/sales/${sale.id}`));
      expect(read.body.data.sale.isActive).toBe(false);
      expect(read.body.data.sale.archivedAt).toBeTruthy();
    });

    it("S15 + S17 previews old, new and savings without saving", async () => {
      const before = await prisma.sale.count({ where: { name: { startsWith: runId } } });
      const res = await asAdmin(request(app).post(`${API}/admin/sales/preview`)).send({
        name: `${runId} preview`,
        discountType: "PERCENTAGE",
        value: 20,
        targets: { products: [productId] },
        startsAt: iso(-1),
        endsAt: iso(5),
      });
      expect(res.status).toBe(200);
      const preview = res.body.data.preview;
      const item = JSON.stringify(preview);
      expect(item).toContain("1000");
      expect(item).toContain("800");
      expect(item).toContain("200");
      expect(await prisma.sale.count({ where: { name: { startsWith: runId } } })).toBe(before);
    });

    it("S16 preview lists another live sale that reaches the same product", async () => {
      await setTimedSales(true);
      const other = (await newSale({ name: `${runId} overlap-existing`, value: 10 })).body.data
        .sale;
      const res = await asAdmin(request(app).post(`${API}/admin/sales/preview`)).send({
        name: `${runId} overlap-preview`,
        discountType: "PERCENTAGE",
        value: 20,
        targets: { products: [productId] },
        startsAt: iso(-1),
        endsAt: iso(5),
      });
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body.data.preview.overlappingSales)).toContain(other.id);
    });

    it("S18 answers 404 for a missing sale", async () => {
      const res = await asAdmin(request(app).get(`${API}/admin/sales/does-not-exist`));
      expect(res.status).toBe(404);
    });
  });

  // ───────────────────────── Switches and public reads ─────────────────────────

  describe("feature switches and public reads (F1–F9)", () => {
    it("F1 returns nothing while timedSales is off", async () => {
      await setTimedSales(false);
      const campaign = (await newCampaign()).body.data.campaign;
      await newSale({ campaignId: campaign.id, startsAt: iso(-1), endsAt: iso(5) });

      const sales = await request(app).get(`${API}/sales`);
      expect(sales.status).toBe(200);
      expect(sales.body.data.sales).toEqual([]);
      const campaigns = await request(app).get(`${API}/campaigns`);
      expect(campaigns.body.data.campaigns).toEqual([]);
      expect((await request(app).get(`${API}/campaigns/slug/${campaign.slug}`)).status).toBe(404);
    });

    it("F2 returns live sales and campaigns once timedSales is on", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign({ showOnHomepage: true })).body.data.campaign;
      const sale = (await newSale({ campaignId: campaign.id, startsAt: iso(-1), endsAt: iso(5) }))
        .body.data.sale;

      const sales = await request(app).get(`${API}/sales`);
      expect(sales.body.data.sales.map((s: { id: string }) => s.id)).toContain(sale.id);
      const campaigns = await request(app).get(`${API}/campaigns`);
      expect(campaigns.body.data.campaigns.map((c: { slug: string }) => c.slug)).toContain(
        campaign.slug,
      );
      expect((await request(app).get(`${API}/campaigns/slug/${campaign.slug}`)).status).toBe(200);
    });

    it("F3 ignores a sale that starts in the future", async () => {
      await setTimedSales(true);
      const sale = (await newSale({ startsAt: iso(2), endsAt: iso(6) })).body.data.sale;
      const sales = await request(app).get(`${API}/sales`);
      expect(sales.body.data.sales.map((s: { id: string }) => s.id)).not.toContain(sale.id);
      expect((await getProduct(productId)).salePrice).toBeNull();
    });

    it("F4 ignores a sale whose end has passed", async () => {
      await setTimedSales(true);
      const sale = (await newSale({ startsAt: iso(-6), endsAt: iso(-2) })).body.data.sale;
      const sales = await request(app).get(`${API}/sales`);
      expect(sales.body.data.sales.map((s: { id: string }) => s.id)).not.toContain(sale.id);
      expect((await getProduct(productId)).salePrice).toBeNull();
    });

    it("F5 ignores a sale inside an inactive campaign", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign()).body.data.campaign;
      await newSale({ campaignId: campaign.id, startsAt: iso(-1), endsAt: iso(5) });
      await asAdmin(request(app).patch(`${API}/admin/campaigns/${campaign.id}/switch`)).send({
        isActive: false,
      });
      expect((await getProduct(productId)).salePrice).toBeNull();
    });

    it("F6 ignores a sale once its campaign window has passed", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign({ startsAt: iso(-5), endsAt: iso(5) })).body.data
        .campaign;
      await newSale({ campaignId: campaign.id, startsAt: iso(-1), endsAt: iso(2) });
      expect((await getProduct(productId)).salePrice).toBe(800);
      // The campaign is shortened to end in the past: the sale must stop being live.
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { endsAt: new Date(Date.now() - 1000) },
      });
      invalidatePublicCache("test: campaign window changed directly in the database");
      expect((await getProduct(productId)).salePrice).toBeNull();
    });

    it("F9 leaves list and page prices unchanged when everything is off", async () => {
      await setTimedSales(false);
      await newSale();
      const page = await getProduct(productId);
      expect(page.salePrice).toBeNull();
      expect(page.regularPrice).toBe(1000);
      expect(Number(page.price)).toBe(1000);
    });
  });

  // ───────────────────────── Campaign page reads (spec 054 FE 3) ─────────────────────────

  describe("campaign page reads (CP1–CP8)", () => {
    const productIdsOf = (res: request.Response): string[] =>
      res.body.data.products.map((p: { id: string }) => p.id);

    it("CP1 lists live and ended slugs, never future, off or archived ones", async () => {
      await setTimedSales(true);
      const live = (await newCampaign()).body.data.campaign;
      const ended = (await newCampaign({ startsAt: iso(-10), endsAt: iso(-1) })).body.data.campaign;
      const future = (await newCampaign({ startsAt: iso(3), endsAt: iso(9) })).body.data.campaign;
      const off = (await newCampaign()).body.data.campaign;
      await asAdmin(request(app).patch(`${API}/admin/campaigns/${off.id}/switch`)).send({
        isActive: false,
      });
      const archived = (await newCampaign()).body.data.campaign;
      await asAdmin(request(app).delete(`${API}/admin/campaigns/${archived.id}`));

      const res = await request(app).get(`${API}/campaigns/slugs`);
      expect(res.status).toBe(200);
      const bySlug = new Map(
        res.body.data.campaigns.map((c: { slug: string; status: string }) => [c.slug, c.status]),
      );
      expect(bySlug.get(live.slug)).toBe("live");
      expect(bySlug.get(ended.slug)).toBe("ended");
      for (const [name, hidden] of Object.entries({ future, off, archived }))
        expect([name, bySlug.has(hidden.slug)]).toEqual([name, false]);
    });

    it("CP2 gives no slugs while every deal switch is off", async () => {
      await setTimedSales(false);
      await newCampaign();
      const res = await request(app).get(`${API}/campaigns/slugs`);
      expect(res.status).toBe(200);
      expect(res.body.data.campaigns).toEqual([]);
    });

    it("CP3 serves an ended campaign by slug, marked ended; a future one is a 404", async () => {
      await setTimedSales(true);
      const ended = (await newCampaign({ startsAt: iso(-10), endsAt: iso(-1) })).body.data.campaign;
      const future = (await newCampaign({ startsAt: iso(3), endsAt: iso(9) })).body.data.campaign;
      const live = (await newCampaign()).body.data.campaign;

      const endedRes = await request(app).get(`${API}/campaigns/slug/${ended.slug}`);
      expect(endedRes.status).toBe(200);
      expect(endedRes.body.data.campaign.status).toBe("ended");
      expect(
        (await request(app).get(`${API}/campaigns/slug/${live.slug}`)).body.data.campaign.status,
      ).toBe("live");
      expect((await request(app).get(`${API}/campaigns/slug/${future.slug}`)).status).toBe(404);
    });

    it("CP4 keeps an ended campaign out of the live list used by the homepage banner", async () => {
      await setTimedSales(true);
      const ended = (
        await newCampaign({ startsAt: iso(-10), endsAt: iso(-1), showOnHomepage: true })
      ).body.data.campaign;
      const res = await request(app).get(`${API}/campaigns`);
      expect(res.body.data.campaigns.map((c: { slug: string }) => c.slug)).not.toContain(
        ended.slug,
      );
    });

    it("CP5 lists the products of the campaign's live sales, priced, and nothing else", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign()).body.data.campaign;
      await newSale({ campaignId: campaign.id, targets: { categories: [categoryId] } });
      // A sale outside the campaign must not widen the page.
      await newSale({ targets: { products: [brandProductId] } });

      const res = await request(app).get(`${API}/campaigns/slug/${campaign.slug}/products`);
      expect(res.status).toBe(200);
      const ids = productIdsOf(res);
      // The category's own product, its subcategory's product and the product with options.
      expect(ids).toEqual(expect.arrayContaining([productId, subProductId, variantProductId]));
      expect(ids).not.toContain(brandProductId);
      const main = res.body.data.products.find((p: { id: string }) => p.id === productId);
      expect(main.regularPrice).toBe(1000);
      expect(main.salePrice).toBe(800);
      expect(res.body.data.pagination.total).toBe(ids.length);
    });

    it("CP6 follows product and brand targets too", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign()).body.data.campaign;
      await newSale({
        campaignId: campaign.id,
        targets: { products: [productId], brands: [brandId] },
      });
      const res = await request(app).get(`${API}/campaigns/slug/${campaign.slug}/products`);
      expect(productIdsOf(res).sort()).toEqual([productId, brandProductId].sort());
    });

    it("CP7 returns an empty page for an ended or sale-less campaign, and 404 for an unknown one", async () => {
      await setTimedSales(true);
      const ended = (await newCampaign({ startsAt: iso(-10), endsAt: iso(-1) })).body.data.campaign;
      const empty = (await newCampaign()).body.data.campaign;
      for (const slug of [ended.slug, empty.slug]) {
        const res = await request(app).get(`${API}/campaigns/slug/${slug}/products`);
        expect(res.status).toBe(200);
        expect(res.body.data.products).toEqual([]);
        expect(res.body.data.pagination.total).toBe(0);
      }
      expect((await request(app).get(`${API}/campaigns/slug/${runId}-nope/products`)).status).toBe(
        404,
      );
    });

    it("CP8 pages the list and caps the page size", async () => {
      await setTimedSales(true);
      const campaign = (await newCampaign()).body.data.campaign;
      await newSale({ campaignId: campaign.id, targets: { categories: [categoryId] } });
      const first = await request(app).get(
        `${API}/campaigns/slug/${campaign.slug}/products?limit=2&page=1`,
      );
      const second = await request(app).get(
        `${API}/campaigns/slug/${campaign.slug}/products?limit=2&page=2`,
      );
      expect(first.body.data.products).toHaveLength(2);
      expect(second.body.data.products).toHaveLength(1);
      expect(first.body.data.pagination.totalPages).toBe(2);
      expect(productIdsOf(first)).not.toEqual(expect.arrayContaining(productIdsOf(second)));
      const capped = await request(app).get(
        `${API}/campaigns/slug/${campaign.slug}/products?limit=9999`,
      );
      expect(capped.body.data.pagination.limit).toBe(48);
    });
  });

  // ───────────────────────── Product reads ─────────────────────────

  describe("product reads (PR1–PR5)", () => {
    it("PR1 + PR3 give the list, id page and slug page the same four fields", async () => {
      await setTimedSales(true);
      const sale = (await newSale({ name: `${runId} read sale`, endsAt: iso(5) })).body.data.sale;

      const byId = await getProduct(productId);
      const bySlug = (await request(app).get(`${API}/products/slug/${productSlug}`)).body.data;
      const list = (
        await request(app)
          .get(`${API}/products`)
          .query({ search: `${runId} product`, limit: 50 })
      ).body.data;
      const inList = list.products.find((p: { id: string }) => p.id === productId);

      for (const p of [byId, bySlug, inList]) {
        expect(p).toBeTruthy();
        expect(p.regularPrice).toBe(1000);
        expect(p.salePrice).toBe(800);
        expect(p.dealName).toBe(sale.name);
        expect(new Date(p.saleEndsAt).toISOString()).toBe(new Date(sale.endsAt).toISOString());
      }
    });

    it("PR2 + PR4 give a plain price when no sale is live", async () => {
      await setTimedSales(true);
      const p = await getProduct(productId);
      expect(p.salePrice).toBeNull();
      expect(p.regularPrice).toBe(1000);
      expect(p.saleEndsAt ?? null).toBeNull();
    });

    it("PR5 discounts a variant from its own price", async () => {
      await setTimedSales(true);
      await newSale({ targets: { products: [variantProductId] } });
      const page = (await request(app).get(`${API}/products/slug/${variantProductSlug}`)).body.data;
      const variant = (page.variants ?? []).find((v: { id: string }) => v.id === variantId);
      expect(variant).toBeTruthy();
      expect(Number(variant.price)).toBe(600);
      // The product-level sale price comes from the product's own price (800 → 640).
      expect(page.salePrice).toBe(640);
    });
  });

  // ───────────────────────── Regressions found while testing ─────────────────────────

  describe("regressions: brand sales, parent categories, fixed amounts", () => {
    const address = {
      fullName: "Sale Buyer",
      phoneNumber: "+923005556667",
      addressLine1: "1 Sale Lane",
      city: "Lahore",
      state: "Punjab",
      postalCode: "54000",
      country: "Pakistan",
    };
    let n = 0;
    const orderOf = async (productIdToBuy: string) => {
      const order = (await createOrder({
        shippingAddress: { ...address },
        billingAddress: { ...address },
        paymentMethod: "COD",
        sameAsShipping: true,
        createAccount: false,
        guestEmail: `${runId}-reg${(n += 1)}@example.test`,
        guestPhone: "+923005556667",
        guestFullName: "Sale Buyer",
        items: [{ productId: productIdToBuy, quantity: 1 }],
      } as never)) as unknown as { id: string };
      return prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
    };
    const listed = async (search: string, id: string) => {
      const list = (await request(app).get(`${API}/products`).query({ search, limit: 50 })).body
        .data;
      return list.products.find((p: { id: string }) => p.id === id);
    };

    it("a brand sale prices the page, the slug page, the list and the order", async () => {
      await setTimedSales(true);
      await newSale({ targets: { brands: [brandId] } }); // 20% of 400
      expect((await getProduct(brandProductId)).salePrice).toBe(320);
      expect(
        (await request(app).get(`${API}/products/slug/${brandProductSlug}`)).body.data.salePrice,
      ).toBe(320);
      expect((await listed(`${runId} brand product`, brandProductId)).salePrice).toBe(320);
      const order = await orderOf(brandProductId);
      expect(Number(order.items[0]!.unitPrice)).toBe(320);
      expect(order.items[0]!.dealType).toBe("SALE");
    });

    it("a sale on a hidden brand still prices the product the same everywhere", async () => {
      await setTimedSales(true);
      await prisma.brand.update({ where: { id: brandId }, data: { isActive: false } });
      try {
        await newSale({ targets: { brands: [brandId] } });
        expect((await getProduct(brandProductId)).salePrice).toBe(320);
        expect((await listed(`${runId} brand product`, brandProductId)).salePrice).toBe(320);
        expect(Number((await orderOf(brandProductId)).items[0]!.unitPrice)).toBe(320);
      } finally {
        await prisma.brand.update({ where: { id: brandId }, data: { isActive: true } });
      }
    });

    it("a sale on a parent category covers a product that sits only in a subcategory", async () => {
      await setTimedSales(true);
      await newSale({ targets: { categories: [categoryId] } }); // sub product costs 500
      expect((await getProduct(subProductId)).salePrice).toBe(400);
      expect(
        (await request(app).get(`${API}/products/slug/${runId}-sub-product`)).body.data.salePrice,
      ).toBe(400);
      expect((await listed(`${runId} sub product`, subProductId)).salePrice).toBe(400);
      expect(Number((await orderOf(subProductId)).items[0]!.unitPrice)).toBe(400);
    });

    it("a sale on a subcategory does not reach the parent's own products", async () => {
      await setTimedSales(true);
      await newSale({ targets: { categories: [subCategoryId] } });
      expect((await getProduct(productId)).salePrice).toBeNull();
      expect((await getProduct(subProductId)).salePrice).toBe(400);
    });

    it("a fixed amount above 90 is accepted and prices the product", async () => {
      await setTimedSales(true);
      const res = await newSale({
        discountType: "FIXED_AMOUNT",
        value: 125,
        targets: { products: [productId] },
      });
      expect(res.status).toBe(201);
      expect((await getProduct(productId)).salePrice).toBe(875);
    });

    it("refuses a percentage above 90 or below 1, on create and on update", async () => {
      expect((await newSale({ value: 91 })).status).toBe(422);
      expect((await newSale({ value: 0.5 })).status).toBe(422);
      const sale = (await newSale()).body.data.sale;
      const update = (value: number, discountType?: string) =>
        asAdmin(request(app).put(`${API}/admin/sales/${sale.id}`)).send({
          value,
          ...(discountType ? { discountType } : {}),
        });
      expect((await update(95)).status).toBe(400); // stored type is a percentage
      expect((await update(200, "FIXED_AMOUNT")).status).toBe(200);
      expect((await update(95, "PERCENTAGE")).status).toBe(400);
    });

    it("a product with three categories is still priced in the list", async () => {
      await setTimedSales(true);
      const extra = await Promise.all(
        [1, 2].map((i) =>
          prisma.category.create({
            data: { name: `${runId} extra${i}`, slug: `${runId}-extra${i}` },
          }),
        ),
      );
      try {
        await prisma.productCategory.createMany({
          data: extra.map((c) => ({ productId: subProductId, categoryId: c.id })),
        });
        // The list only loads two categories per product; the sale targets the third.
        await newSale({ targets: { categories: [extra[1]!.id] } });
        expect((await listed(`${runId} sub product`, subProductId)).salePrice).toBe(400);
      } finally {
        await prisma.productCategory.deleteMany({
          where: { categoryId: { in: extra.map((c) => c.id) } },
        });
        await prisma.category.deleteMany({ where: { id: { in: extra.map((c) => c.id) } } });
      }
    });
  });

  // ───────────────────────── BE 2: listing price, filter, sort, option prices ─────────────────────────

  describe("listing price, price filter and sort, option prices (BE 2)", () => {
    const stored = async (id: string) =>
      (await prisma.product.findUniqueOrThrow({ where: { id } })).currentPrice;
    const search = async (query: Record<string, string>) =>
      (
        await request(app)
          .get(`${API}/products`)
          .query({ search: runId, limit: 50, ...query })
      ).body.data.products as Array<{ id: string }>;
    const ours = () => [productId, subProductId, brandProductId, variantProductId];

    it("L1 a live sale stores the listing price, a subcategory product included", async () => {
      await setTimedSales(true);
      await newSale({ targets: { categories: [categoryId] } }); // 20%
      expect(Number(await stored(productId))).toBe(800);
      expect(Number(await stored(subProductId))).toBe(400);
      expect(await stored(brandProductId)).toBeNull(); // not in the category
    });

    it("L2 switching the sale off clears it at once", async () => {
      await setTimedSales(true);
      const sale = (await newSale()).body.data.sale;
      expect(Number(await stored(productId))).toBe(800);
      await asAdmin(request(app).patch(`${API}/admin/sales/${sale.id}/switch`)).send({
        isActive: false,
      });
      expect(await stored(productId)).toBeNull();
    });

    it("L3 switching Timed sales off clears every listing price", async () => {
      await setTimedSales(true);
      await newSale();
      expect(Number(await stored(productId))).toBe(800);
      await setTimedSales(false);
      expect(await stored(productId)).toBeNull();
    });

    it("L4 the price filter follows the sale price, and plain price when none", async () => {
      await setTimedSales(true);
      // 1000 normally; 800 on sale. Range 700–900 holds only the sale price.
      expect((await search({ minPrice: "700", maxPrice: "900" })).map((p) => p.id)).not.toContain(
        productId,
      );
      await newSale({ targets: { products: [productId] } });
      const inRange = (await search({ minPrice: "700", maxPrice: "900" })).map((p) => p.id);
      expect(inRange).toContain(productId);
      // The regular price no longer matches a range that holds only 1000
      expect((await search({ minPrice: "950", maxPrice: "1100" })).map((p) => p.id)).not.toContain(
        productId,
      );
    });

    it("L5 price sort follows the sale price", async () => {
      await setTimedSales(true);
      // product 1000 → 300 on a 70% sale; sub 500; brand 400; variant product 800
      await newSale({ discountType: "PERCENTAGE", value: 70, targets: { products: [productId] } });
      const order = (sort: string) =>
        search({ sortBy: sort }).then((list) =>
          list.map((p) => p.id).filter((id) => ours().includes(id)),
        );
      expect(await order("price_asc")).toEqual([
        productId,
        brandProductId,
        subProductId,
        variantProductId,
      ]);
      expect(await order("price_desc")).toEqual([
        variantProductId,
        subProductId,
        brandProductId,
        productId,
      ]);
    });

    it("L6 price sort and filter are the plain ones while nothing is on sale", async () => {
      await setTimedSales(true);
      const asc = (await search({ sortBy: "price_asc" }))
        .map((p) => p.id)
        .filter((id) => ours().includes(id));
      expect(asc).toEqual([brandProductId, subProductId, variantProductId, productId]);
      expect((await search({ minPrice: "900", maxPrice: "1100" })).map((p) => p.id)).toContain(
        productId,
      );
    });

    it("L7 price sort paginates over the sale-aware order", async () => {
      await setTimedSales(true);
      await newSale({ discountType: "PERCENTAGE", value: 70, targets: { products: [productId] } });
      const first = (await search({ sortBy: "price_asc", limit: "1" }))[0];
      expect(first?.id).toBe(productId);
      const second = (await search({ sortBy: "price_asc", limit: "1", page: "2" }))[0];
      expect(second?.id).toBe(brandProductId);
    });

    it("O-opt a sale gives each option its own sale price and the card a 'From' sale price", async () => {
      await setTimedSales(true);
      await newSale({ targets: { products: [variantProductId] } }); // 20%: option 600 → 480
      const page = (await request(app).get(`${API}/products/slug/${variantProductSlug}`)).body.data;
      const option = page.variants.find((v: { id: string }) => v.id === variantId);
      expect(option).toMatchObject({ regularPrice: 600, salePrice: 480 });
      expect(page.variantOptions).toMatchObject({ fromPrice: 600, fromSalePrice: 480 });
      const card = (await search({ search: `${runId} variant product` })).find(
        (p) => p.id === variantProductId,
      ) as unknown as { variantOptions: { fromSalePrice: number } };
      expect(card.variantOptions.fromSalePrice).toBe(480);
    });

    it("O-var the quick view's options list (GET /products/:id/variants) carries the same sale prices", async () => {
      // Found in the FE 2 browser run: the card said "Rs. 2,000" while the quick view's options said "Rs. 2,500".
      const options = async () =>
        (await request(app).get(`${API}/products/${variantProductId}/variants`)).body.data
          .variants as Array<{ id: string; price: unknown }>;

      await setTimedSales(true);
      expect((await options())[0]).not.toHaveProperty("salePrice"); // nothing on sale: unchanged

      await newSale({ targets: { products: [variantProductId] } }); // 20%: option 600 → 480
      const option = (await options()).find((v) => v.id === variantId);
      expect(option).toMatchObject({ regularPrice: 600, salePrice: 480 });

      await setTimedSales(false); // switched off: plain again at once
      expect((await options()).find((v) => v.id === variantId)).not.toHaveProperty("salePrice");
    });

    it("O-opt answers are unchanged while nothing is on sale", async () => {
      await setTimedSales(true);
      const page = (await request(app).get(`${API}/products/slug/${variantProductSlug}`)).body.data;
      expect(page.variants[0]).not.toHaveProperty("salePrice");
      expect(page.variantOptions).not.toHaveProperty("fromSalePrice");
    });

    it("O-lists the featured, new-arrival, locally-made and category lists carry sale prices", async () => {
      await setTimedSales(true);
      await prisma.product.update({
        where: { id: productId },
        data: { isFeatured: true, isNewArrival: true, locallyManufactured: true },
      });
      await newSale({ targets: { products: [productId] } });
      for (const path of [
        "/products/featured",
        "/products/new-arrivals",
        "/products/locally-manufactured",
      ]) {
        const body = (await request(app).get(`${API}${path}`).query({ limit: 100 })).body.data;
        const list = (Array.isArray(body) ? body : body.products) as Array<{
          id: string;
          salePrice: number | null;
        }>;
        expect({ path, price: list.find((p) => p.id === productId)?.salePrice }).toEqual({
          path,
          price: 800,
        });
      }
      const category = (
        await request(app)
          .get(`${API}/categories/slug/${runId}-category/products`)
          .query({ limit: 50 })
      ).body.data;
      expect(category.products.find((p: { id: string }) => p.id === productId).salePrice).toBe(800);
      await prisma.product.update({
        where: { id: productId },
        data: { isFeatured: false, isNewArrival: false, locallyManufactured: false },
      });
    });
  });

  // ───────────────────────── Orders ─────────────────────────

  describe("web orders (O1–O7)", () => {
    const address = {
      fullName: "Sale Buyer",
      phoneNumber: "+923005556667",
      addressLine1: "1 Sale Lane",
      city: "Lahore",
      state: "Punjab",
      postalCode: "54000",
      country: "Pakistan",
    };
    let counter = 0;
    const place = (items: Array<{ productId: string; quantity: number; variantId?: string }>) =>
      createOrder({
        shippingAddress: { ...address },
        billingAddress: { ...address },
        paymentMethod: "COD",
        sameAsShipping: true,
        createAccount: false,
        guestEmail: `${runId}-buyer${(counter += 1)}@example.test`,
        guestPhone: "+923005556667",
        guestFullName: "Sale Buyer",
        items,
      } as never);

    it("O1–O4 prices the order from the sale and does not subtract the saving twice", async () => {
      await setTimedSales(true);
      const sale = (await newSale({ name: `${runId} order sale` })).body.data.sale;
      const order = (await place([{ productId, quantity: 2 }])) as unknown as {
        id: string;
      };
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true },
      });
      const item = row.items[0]!;
      expect(Number(item.unitPrice)).toBe(800);
      expect(Number(item.regularUnitPrice)).toBe(1000);
      expect(item.dealType).toBe("SALE");
      expect(item.dealName).toBe(sale.name);
      expect(Number(row.subtotal)).toBe(1600);
      expect(Number(row.autoDiscountAmount)).toBe(400);
      expect(row.autoDiscountName).toBe(sale.name);
      // Subtotal already has the saving taken out; total = subtotal + fees − promo discount only.
      expect(Number(row.total)).toBe(
        Number(row.subtotal) +
          Number(row.shippingCost ?? 0) +
          Number(row.tax ?? 0) +
          Number(row.giftWrapFee ?? 0) -
          Number(row.discountAmount ?? 0),
      );
    });

    it("O5 leaves an order with no live sale untouched", async () => {
      await setTimedSales(true);
      const order = (await place([{ productId: subProductId, quantity: 1 }])) as unknown as {
        id: string;
      };
      const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(Number(row.autoDiscountAmount)).toBe(0);
      expect(row.autoDiscountName).toBeNull();
      expect(Number(row.subtotal)).toBe(500);
    });

    it("O6 prices from the server's current state when a sale is switched off", async () => {
      await setTimedSales(true);
      const sale = (await newSale({ targets: { products: [productId] } })).body.data.sale;
      expect((await getProduct(productId)).salePrice).toBe(800);
      await asAdmin(request(app).patch(`${API}/admin/sales/${sale.id}/switch`)).send({
        isActive: false,
      });
      const order = (await place([{ productId, quantity: 1 }])) as unknown as { id: string };
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true },
      });
      expect(Number(row.items[0]!.unitPrice)).toBe(1000);
      expect(Number(row.autoDiscountAmount)).toBe(0);
    });

    it("O1 on a variant discounts the variant's own price", async () => {
      await setTimedSales(true);
      await newSale({ targets: { products: [variantProductId] } });
      const order = (await place([
        { productId: variantProductId, variantId, quantity: 1 },
      ])) as unknown as { id: string };
      const row = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true },
      });
      expect(Number(row.items[0]!.regularUnitPrice)).toBe(600);
      expect(Number(row.items[0]!.unitPrice)).toBe(480);
    });

    it("O7 still enforces stock after pricing", async () => {
      await setTimedSales(true);
      await newSale({ targets: { products: [productId] } });
      await expect(place([{ productId, quantity: 100000 }])).rejects.toThrow(/stock|available/i);
    });
  });
});
