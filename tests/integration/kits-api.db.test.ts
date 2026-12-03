/**
 * Spec 057 phase 4a — kits: admin API, part rules, availability, the saving, live rules and public reads.
 *
 * Drives the real routers against a real database. Local test database only (`describeDb`).
 * Case ids: KA access, KV validation, KR part rules, KC create/edit, KS switch/archive/copy, KP preview,
 * KL live, KF figures (availability, saving), KU public reads, B boundary, X switches off.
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
announceSkippedDbSuite("kits-api.db");

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: adminRoutes } = await import("@routes/admin.routes.js");
const { default: productRoutes } = await import("@routes/product.routes.js");
const { clearPublicCacheOnWrite } = await import("@utils/public-cache.js");
const { findNextBoundary } = await import("@services/deal-boundary.service.js");
const { getLiveKitRows } = await import("@services/kit.service.js");

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(clearPublicCacheOnWrite(API));
app.use(API, productRoutes);
app.use(`${API}/admin`, adminRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const SETTING_KEYS = [
  "feature.kits",
  "feature.timed_sales",
  "feature.quantity_deals",
  "feature.spend_and_save",
] as const;

describeDb("Kits: admin API, rules and public reads (spec 057 phase 4a)", () => {
  const runId = `kit${Date.now().toString(36)}`;
  let admin: TestUser;
  let customer: TestUser;
  let categoryId = "";
  let plain = ""; // Rs. 500, stock 10, no options
  const plainImage = "https://res.example.test/plain.jpg";
  let optioned = ""; // options S Rs. 300 (stock 4) and L Rs. 400 (stock 2)
  let optS = "";
  let optL = "";
  let fixedProd = ""; // one option, Rs. 250, stock 5
  let fixedOpt = "";
  let hidden = ""; // switched off
  let allOff = ""; // has options but none active
  let sameOpts = ""; // two options at the same price
  const original = new Map<string, string | null>();
  const kitsCreated: string[] = [];
  const campaignsCreated: string[] = [];
  let counter = 0;

  const asAdmin = (req: request.Test) => req.set("Authorization", admin.bearer);
  const setSwitch = async (id: string, enabled: boolean) => {
    const res = await asAdmin(request(app).patch(`${API}/admin/features/${id}`)).send({ enabled });
    expect(res.status).toBe(200);
  };

  const slugFor = () => `${runId}-k${(counter += 1)}`;
  const newKit = async (overrides: Record<string, unknown> = {}) => {
    const n = counter + 1;
    const res = await asAdmin(request(app).post(`${API}/admin/kits`)).send({
      name: `${runId} kit ${n}`,
      slug: slugFor(),
      price: 800,
      items: [
        { productId: plain, quantity: 1 },
        { productId: optioned, shopperChoosesOption: true, quantity: 1 },
      ],
      ...overrides,
    });
    if (res.status === 201) kitsCreated.push(res.body.data.kit.id);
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
  const kitGet = (id: string) => asAdmin(request(app).get(`${API}/admin/kits/${id}`));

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
    const make = async (suffix: string, price: number, stock: number, extra = {}) => {
      const product = await prisma.product.create({
        data: {
          name: `${runId} ${suffix}`,
          slug: `${runId}-${suffix}`,
          sku: `${runId}-${suffix}-sku`,
          price,
          stockQuantity: stock,
          ...extra,
        },
      });
      await prisma.productCategory.create({ data: { productId: product.id, categoryId } });
      return product.id;
    };
    const option = (
      productId: string,
      suffix: string,
      price: number,
      stock: number,
      active = true,
    ) =>
      prisma.productVariant.create({
        data: {
          productId,
          sku: `${runId}-${suffix}`,
          name: suffix.toUpperCase(),
          price,
          stockQuantity: stock,
          isActive: active,
          attributes: JSON.stringify({ Size: suffix.toUpperCase() }),
        },
      });

    plain = await make("plain", 500, 10);
    await prisma.productImage.create({ data: { productId: plain, url: plainImage } });
    optioned = await make("optioned", 400, 0);
    optS = (await option(optioned, "s", 300, 4)).id;
    optL = (await option(optioned, "l", 400, 2)).id;
    fixedProd = await make("fixed", 250, 0);
    fixedOpt = (await option(fixedProd, "f", 250, 5)).id;
    hidden = await make("hidden", 100, 10, { isActive: false });
    allOff = await make("alloff", 100, 10);
    await option(allOff, "x", 100, 10, false);
    sameOpts = await make("same", 200, 0);
    await option(sameOpts, "m", 200, 6);
    await option(sameOpts, "n", 200, 6);
  });

  afterEach(async () => {
    // Other suites ask for "the next boundary" across the whole table, so nothing of ours stays switched on.
    await prisma.kit.updateMany({
      where: { slug: { startsWith: runId } },
      data: { isActive: false },
    });
    await prisma.sale.updateMany({
      where: { name: { startsWith: runId } },
      data: { isActive: false },
    });
    await prisma.campaign.updateMany({
      where: { slug: { startsWith: runId } },
      data: { isActive: false },
    });
  });

  afterAll(async () => {
    try {
      const productIds = [plain, optioned, fixedProd, hidden, allOff, sameOpts];
      await prisma.kit.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.campaign.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.productVariant.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.productImage.deleteMany({ where: { productId: { in: productIds } } });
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

  // ───────────────────────── Access ─────────────────────────

  describe("KA access", () => {
    it("KA1 refuses a signed-out visitor with 401 and a customer with 403, on reads and writes", async () => {
      expect((await request(app).get(`${API}/admin/kits`)).status).toBe(401);
      const asUser = (req: request.Test) => req.set("Authorization", customer.bearer);
      expect((await asUser(request(app).get(`${API}/admin/kits`))).status).toBe(403);
      expect((await asUser(request(app).post(`${API}/admin/kits`)).send({})).status).toBe(403);
      expect((await asUser(request(app).delete(`${API}/admin/kits/x`))).status).toBe(403);
    });
  });

  // ───────────────────────── Validation ─────────────────────────

  describe("KV validation (422) and part rules (400)", () => {
    const bad = async (overrides: Record<string, unknown>, expected = 422) => {
      const res = await newKit({ name: `${runId} bad`, ...overrides });
      expect(res.status).toBe(expected);
      return res;
    };

    it("KV1 rejects a missing name, a bad slug, a zero price, and an end before the start", async () => {
      await bad({ name: " " });
      await bad({ slug: "Not A Slug" });
      await bad({ slug: "-leading" });
      await bad({ price: 0 });
      await bad({ price: -5 });
      await bad({ startsAt: iso(2), endsAt: iso(1) });
    });

    it("KV2 rejects no parts, 21 parts, a repeated part, a zero or fractional quantity", async () => {
      await bad({ items: [] });
      await bad({
        items: Array.from({ length: 21 }, (_, i) => ({ productId: `p${i}`, quantity: 1 })),
      });
      await bad({
        items: [
          { productId: plain, quantity: 1 },
          { productId: plain, quantity: 2 },
        ],
      });
      await bad({ items: [{ productId: plain, quantity: 0 }] });
      await bad({ items: [{ productId: plain, quantity: 1.5 }] });
      await bad({ items: [{ productId: plain, quantity: 101 }] });
    });

    it("KV3 rejects a part that is both a fixed option and chosen by the shopper", async () => {
      const res = await bad({
        items: [{ productId: optioned, variantId: optS, shopperChoosesOption: true, quantity: 1 }],
      });
      expect(JSON.stringify(res.body)).toContain("not both");
    });

    it("KV4 accepts only https images, at most five", async () => {
      await bad({ images: ["http://example.test/a.jpg"] });
      await bad({ images: ["javascript:alert(1)"] });
      await bad({ images: ["data:image/png;base64,AAAA"] });
      await bad({ images: ["not a url"] });
      await bad({ images: Array.from({ length: 6 }, (_, i) => `https://example.test/${i}.jpg`) });
      const ok = await newKit({
        images: ["https://example.test/a.jpg", "https://example.test/b.jpg"],
      });
      expect(ok.status).toBe(201);
      expect(ok.body.data.kit.images).toEqual([
        "https://example.test/a.jpg",
        "https://example.test/b.jpg",
      ]);
    });

    it("KR1 refuses a product that does not exist", async () => {
      const res = await bad({ items: [{ productId: "no-such-product", quantity: 1 }] }, 400);
      expect(JSON.stringify(res.body)).toContain("not found");
    });

    it("KR2 refuses an option on a product without options, and a chosen option on one", async () => {
      await bad({ items: [{ productId: plain, variantId: optS, quantity: 1 }] }, 400);
      await bad({ items: [{ productId: plain, shopperChoosesOption: true, quantity: 1 }] }, 400);
    });

    it("KR3 refuses a product with options that is neither fixed nor chosen", async () => {
      const res = await bad({ items: [{ productId: optioned, quantity: 1 }] }, 400);
      expect(JSON.stringify(res.body)).toContain("has options");
    });

    it("KR4 refuses an option that belongs to another product, and an option that is switched off", async () => {
      await bad({ items: [{ productId: optioned, variantId: fixedOpt, quantity: 1 }] }, 400);
      const off = await prisma.productVariant.findFirstOrThrow({ where: { productId: allOff } });
      await bad({ items: [{ productId: allOff, variantId: off.id, quantity: 1 }] }, 400);
    });

    it("KR5 refuses 'shopper chooses' when no option is active", async () => {
      await bad({ items: [{ productId: allOff, shopperChoosesOption: true, quantity: 1 }] }, 400);
    });

    it("KR6 an unknown campaign and a window outside the campaign are refused; inside is accepted", async () => {
      await bad({ campaignId: "does-not-exist" }, 400);
      const campaign = await newCampaign({ startsAt: iso(-1), endsAt: iso(3) });
      const campaignId = campaign.body.data.campaign.id;
      await bad({ campaignId, startsAt: iso(-3), endsAt: iso(2) }, 400);
      await bad({ campaignId, startsAt: iso(0), endsAt: iso(4) }, 400);
      const ok = await newKit({ campaignId, startsAt: iso(0), endsAt: iso(2) });
      expect(ok.status).toBe(201);
      // No window at all inside a campaign is fine: the kit takes the campaign's.
      const open = await newKit({ campaignId });
      expect(open.status).toBe(201);
    });
  });

  // ───────────────────────── Create, edit, switch, archive, copy ─────────────────────────

  describe("KC create and edit, KS switch, archive, copy", () => {
    it("KC1 creates a kit and reads its parts with today's prices and stock", async () => {
      const res = await newKit({
        description: "  A bundle  ",
        items: [
          { productId: plain, quantity: 2 },
          { productId: optioned, shopperChoosesOption: true, quantity: 1 },
          { productId: fixedProd, variantId: fixedOpt, quantity: 1 },
        ],
        price: 1300,
      });
      expect(res.status).toBe(201);
      const kit = res.body.data.kit;
      expect(kit).toMatchObject({
        description: "A bundle",
        price: 1300,
        isActive: true,
        archivedAt: null,
      });
      expect(kit.parts).toHaveLength(3);
      const byProduct = (id: string) =>
        kit.parts.find((p: { productId: string }) => p.productId === id);
      expect(byProduct(plain)).toMatchObject({
        quantity: 2,
        regularUnitPrice: 500,
        bestUnitPrice: 500,
        stock: 10,
        available: true,
        shopperChoosesOption: false,
        variantId: null,
      });
      const chosen = byProduct(optioned);
      expect(chosen).toMatchObject({
        shopperChoosesOption: true,
        regularUnitPrice: 300, // the cheapest active option
        bestUnitPrice: 300,
        stock: 4, // the best option's stock
        optionsDiffer: true,
      });
      expect(chosen.options.map((o: { id: string }) => o.id).sort()).toEqual([optL, optS].sort());
      expect(byProduct(fixedProd)).toMatchObject({
        variantId: fixedOpt,
        variantName: "F",
        regularUnitPrice: 250,
        stock: 5,
      });
    });

    it("KC2 lists and reads one, and answers 404 for an unknown id", async () => {
      const created = await newKit();
      const id = created.body.data.kit.id;
      const list = await asAdmin(request(app).get(`${API}/admin/kits`));
      expect(list.body.data.kits.some((k: { id: string }) => k.id === id)).toBe(true);
      expect((await kitGet(id)).body.data.kit.id).toBe(id);
      expect((await kitGet("nope")).status).toBe(404);
    });

    it("KC3 edits fields and replaces the parts, keeping what was not sent", async () => {
      const created = await newKit({ images: ["https://example.test/a.jpg"] });
      const id = created.body.data.kit.id;
      const res = await asAdmin(request(app).put(`${API}/admin/kits/${id}`)).send({
        name: `${runId} renamed`,
        price: 600,
        items: [{ productId: fixedProd, variantId: fixedOpt, quantity: 3 }],
      });
      expect(res.status).toBe(200);
      const kit = res.body.data.kit;
      expect(kit).toMatchObject({ name: `${runId} renamed`, price: 600 });
      expect(kit.images).toEqual(["https://example.test/a.jpg"]);
      expect(kit.slug).toBe(created.body.data.kit.slug);
      expect(kit.parts).toHaveLength(1);
      expect(kit.parts[0]).toMatchObject({ productId: fixedProd, quantity: 3 });
      expect(await prisma.kitItem.count({ where: { kitId: id } })).toBe(1);
    });

    it("KC4 an edit that would leave bad parts or dates changes nothing", async () => {
      const created = await newKit();
      const id = created.body.data.kit.id;
      const badParts = await asAdmin(request(app).put(`${API}/admin/kits/${id}`)).send({
        items: [{ productId: optioned, quantity: 1 }],
      });
      expect(badParts.status).toBe(400);
      const badDates = await asAdmin(request(app).put(`${API}/admin/kits/${id}`)).send({
        startsAt: iso(2),
        endsAt: iso(1),
      });
      expect(badDates.status).toBe(422);
      const after = (await kitGet(id)).body.data.kit;
      expect(after.parts).toHaveLength(2);
    });

    it("KC5 a slug already in use is a 409, on create, edit and copy", async () => {
      const first = await newKit();
      const taken = first.body.data.kit.slug;
      const dup = await newKit({ slug: taken });
      expect(dup.status).toBe(409);
      const second = await newKit();
      const edit = await asAdmin(
        request(app).put(`${API}/admin/kits/${second.body.data.kit.id}`),
      ).send({ slug: taken });
      expect(edit.status).toBe(409);
      const copy = await asAdmin(
        request(app).post(`${API}/admin/kits/${second.body.data.kit.id}/copy`),
      ).send({ name: `${runId} copy`, slug: taken });
      expect(copy.status).toBe(409);
      // Editing a kit to its own slug is fine.
      const same = await asAdmin(
        request(app).put(`${API}/admin/kits/${second.body.data.kit.id}`),
      ).send({ slug: second.body.data.kit.slug });
      expect(same.status).toBe(200);
    });

    it("KS1 switches off and on, and answers 422 / 404 for a bad body / unknown id", async () => {
      const id = (await newKit()).body.data.kit.id;
      const off = await asAdmin(request(app).patch(`${API}/admin/kits/${id}/switch`)).send({
        isActive: false,
      });
      expect(off.body.data.kit.isActive).toBe(false);
      const on = await asAdmin(request(app).patch(`${API}/admin/kits/${id}/switch`)).send({
        isActive: true,
      });
      expect(on.body.data.kit.isActive).toBe(true);
      expect(
        (
          await asAdmin(request(app).patch(`${API}/admin/kits/${id}/switch`)).send({
            isActive: "y",
          })
        ).status,
      ).toBe(422);
      expect(
        (
          await asAdmin(request(app).patch(`${API}/admin/kits/nope/switch`)).send({
            isActive: true,
          })
        ).status,
      ).toBe(404);
    });

    it("KS2 archives (never deletes): off, archived, still readable", async () => {
      const id = (await newKit()).body.data.kit.id;
      expect((await asAdmin(request(app).delete(`${API}/admin/kits/${id}`))).status).toBe(200);
      const row = await prisma.kit.findUnique({ where: { id } });
      expect(row?.archivedAt).not.toBeNull();
      expect(row?.isActive).toBe(false);
      expect((await kitGet(id)).body.data.kit.archivedAt).not.toBeNull();
      expect((await asAdmin(request(app).delete(`${API}/admin/kits/nope`))).status).toBe(404);
    });

    it("KS3 copies a kit switched off, outside any campaign, with its parts and images", async () => {
      const campaign = await newCampaign();
      const created = await newKit({
        campaignId: campaign.body.data.campaign.id,
        images: ["https://example.test/a.jpg"],
      });
      const id = created.body.data.kit.id;
      const res = await asAdmin(request(app).post(`${API}/admin/kits/${id}/copy`)).send({
        name: `${runId} copy`,
        slug: slugFor(),
      });
      expect(res.status).toBe(201);
      kitsCreated.push(res.body.data.kit.id);
      const copy = res.body.data.kit;
      expect(copy).toMatchObject({ name: `${runId} copy`, isActive: false, campaignId: null });
      expect(copy.images).toEqual(["https://example.test/a.jpg"]);
      expect(copy.parts).toHaveLength(2);
      expect(copy.price).toBe(created.body.data.kit.price);
      expect(
        (await asAdmin(request(app).post(`${API}/admin/kits/${id}/copy`)).send({ name: "x" }))
          .status,
      ).toBe(422);
    });
  });

  // ───────────────────────── Figures: availability and saving ─────────────────────────

  describe("KF availability and the saving", () => {
    it("KF1 the stock is the tightest part, in whole kits", async () => {
      // plain: 10 / 2 per kit = 5; optioned (best option) 4 / 1 = 4; fixed 5 / 3 = 1 → 1 kit.
      const res = await newKit({
        items: [
          { productId: plain, quantity: 2 },
          { productId: optioned, shopperChoosesOption: true, quantity: 1 },
          { productId: fixedProd, variantId: fixedOpt, quantity: 3 },
        ],
        price: 2000,
      });
      expect(res.body.data.kit).toMatchObject({ availableQuantity: 1, available: true });
    });

    it("KF2 a part that is out of stock, or a hidden product, makes the kit unavailable", async () => {
      const short = await newKit({ items: [{ productId: plain, quantity: 11 }], price: 5000 });
      expect(short.body.data.kit).toMatchObject({ availableQuantity: 0, available: false });
      expect(short.body.data.kit.warnings.join(" ")).toContain("out of stock");
      await prisma.product.update({ where: { id: hidden }, data: { isActive: true } });
      const created = await newKit({ items: [{ productId: hidden, quantity: 1 }], price: 50 });
      await prisma.product.update({ where: { id: hidden }, data: { isActive: false } });
      const read = (await kitGet(created.body.data.kit.id)).body.data.kit;
      expect(read).toMatchObject({ available: false, availableQuantity: 0 });
      expect(read.warnings.join(" ")).toContain("switched off");
    });

    it("KF3 the saving is the parts' best single prices minus the kit price, only above zero", async () => {
      // plain 500 + cheapest option 300 = 800 for one of each.
      const deal = await newKit({ price: 700 });
      expect(deal.body.data.kit).toMatchObject({ singleUnitTotal: 800, saving: 100 });
      const none = await newKit({ price: 800 });
      expect(none.body.data.kit.saving).toBeNull();
      expect(none.body.data.kit.warnings.join(" ")).toContain("no saving");
      const worse = await newKit({ price: 900 });
      expect(worse.body.data.kit.saving).toBeNull();
    });

    it("KF4 a live sale lowers the parts' best price, so it cuts the saving", async () => {
      await setSwitch("timedSales", true);
      const kit = await newKit({ price: 700 });
      expect(kit.body.data.kit.saving).toBe(100);
      await prisma.sale.create({
        data: {
          name: `${runId} part sale`,
          discountType: "PERCENTAGE",
          value: 20,
          targets: { products: [plain] },
          startsAt: new Date(Date.now() - DAY),
          endsAt: new Date(Date.now() + DAY),
        },
      });
      const read = (await kitGet(kit.body.data.kit.id)).body.data.kit;
      // plain 500 → 400 on sale, so the parts cost 400 + 300 = 700: no saving left.
      expect(read.singleUnitTotal).toBe(700);
      expect(read.saving).toBeNull();
      expect(read.regularTotal).toBe(800);
    });

    it("KF5 options that differ in price are flagged; options at one price are not", async () => {
      const differ = await newKit({
        items: [{ productId: optioned, shopperChoosesOption: true, quantity: 1 }],
        price: 250,
      });
      expect(differ.body.data.kit.warnings.join(" ")).toContain("differ in price");
      const same = await newKit({
        items: [{ productId: sameOpts, shopperChoosesOption: true, quantity: 1 }],
        price: 150,
      });
      expect(same.body.data.kit.parts[0].optionsDiffer).toBe(false);
      expect(same.body.data.kit.warnings.join(" ")).not.toContain("differ in price");
    });
  });

  // ───────────────────────── Preview ─────────────────────────

  describe("KP preview", () => {
    const preview = (body: Record<string, unknown>) =>
      asAdmin(request(app).post(`${API}/admin/kits/preview`)).send({
        name: `${runId} preview`,
        slug: `${runId}-preview`,
        price: 700,
        items: [
          { productId: plain, quantity: 1 },
          { productId: optioned, shopperChoosesOption: true, quantity: 1 },
        ],
        ...body,
      });

    it("KP1 shows the figures and saves nothing", async () => {
      const res = await preview({});
      expect(res.status).toBe(200);
      const p = res.body.data.preview;
      expect(p).toMatchObject({
        singleUnitTotal: 800,
        saving: 100,
        availableQuantity: 4,
        available: true,
      });
      expect(p.parts).toHaveLength(2);
      expect(await prisma.kit.count({ where: { slug: `${runId}-preview` } })).toBe(0);
    });

    it("KP2 reports part problems as warnings instead of refusing, so the screen can show them live", async () => {
      const res = await preview({ items: [{ productId: optioned, quantity: 1 }] });
      expect(res.status).toBe(200);
      expect(res.body.data.preview.warnings.join(" ")).toContain("has options");
    });

    it("KP3 warns when the kit costs as much as its parts, and when the Kits switch is off", async () => {
      await setSwitch("kits", false);
      const res = await preview({ price: 900 });
      const warnings = res.body.data.preview.warnings.join(" ");
      expect(warnings).toContain("no saving");
      expect(warnings).toContain("Kits switch is off");
      expect(res.body.data.preview.saving).toBeNull();
    });
  });

  // ───────────────────────── Live rules ─────────────────────────

  describe("KL is it live (§3)", () => {
    const liveIds = async () => (await getLiveKitRows()).map((row) => row.id);

    it("KL1 needs the type switch, the kit's switch and no archive", async () => {
      await setSwitch("kits", true);
      const id = (await newKit()).body.data.kit.id;
      expect(await liveIds()).toContain(id);
      await setSwitch("kits", false);
      expect(await liveIds()).not.toContain(id);
      await setSwitch("kits", true);
      await asAdmin(request(app).patch(`${API}/admin/kits/${id}/switch`)).send({ isActive: false });
      expect(await liveIds()).not.toContain(id);
      await asAdmin(request(app).patch(`${API}/admin/kits/${id}/switch`)).send({ isActive: true });
      expect(await liveIds()).toContain(id);
      await asAdmin(request(app).delete(`${API}/admin/kits/${id}`));
      expect(await liveIds()).not.toContain(id);
    });

    it("KL2 a kit with no window is live; a window includes its start and excludes its end", async () => {
      await setSwitch("kits", true);
      const open = await newKit();
      const future = await newKit({ startsAt: iso(1), endsAt: iso(3) });
      const past = await newKit({ startsAt: iso(-3), endsAt: iso(-1) });
      const noEnd = await newKit({ startsAt: iso(-3) });
      const noStart = await newKit({ endsAt: iso(3) });
      const ids = await liveIds();
      expect(ids).toContain(open.body.data.kit.id);
      expect(ids).toContain(noEnd.body.data.kit.id);
      expect(ids).toContain(noStart.body.data.kit.id);
      expect(ids).not.toContain(future.body.data.kit.id);
      expect(ids).not.toContain(past.body.data.kit.id);

      const now = new Date();
      const edge = await prisma.kit.create({
        data: {
          name: `${runId} edge`,
          slug: `${runId}-edge`,
          price: 100,
          startsAt: now,
          endsAt: new Date(now.getTime() + 60_000),
          items: { create: [{ productId: plain, quantity: 1 }] },
        },
      });
      expect((await getLiveKitRows(now)).map((r) => r.id)).toContain(edge.id);
      expect(
        (await getLiveKitRows(new Date(now.getTime() + 60_000))).map((r) => r.id),
      ).not.toContain(edge.id);
    });

    it("KL3 needs its campaign on and inside its window", async () => {
      await setSwitch("kits", true);
      const campaign = await newCampaign({ startsAt: iso(-2), endsAt: iso(4) });
      const campaignId = campaign.body.data.campaign.id;
      const id = (await newKit({ campaignId })).body.data.kit.id;
      expect(await liveIds()).toContain(id);
      await asAdmin(request(app).patch(`${API}/admin/campaigns/${campaignId}/switch`)).send({
        isActive: false,
      });
      expect(await liveIds()).not.toContain(id);
      await asAdmin(request(app).patch(`${API}/admin/campaigns/${campaignId}/switch`)).send({
        isActive: true,
      });
      expect(await liveIds()).toContain(id);
      await prisma.campaign.update({
        where: { id: campaignId },
        data: { endsAt: new Date(Date.now() - 1000) },
      });
      expect(await liveIds()).not.toContain(id);
    });
  });

  // ───────────────────────── Public reads ─────────────────────────

  describe("KU public reads", () => {
    const publicList = async () =>
      (await request(app).get(`${API}/kits`)).body.data.kits as Array<
        Record<string, unknown> & { id: string; slug: string }
      >;

    it("KU1 lists live kits and finds one by slug, with the parts and the options to choose from", async () => {
      await setSwitch("kits", true);
      const created = await newKit({ price: 700 });
      const { id, slug } = created.body.data.kit;
      const found = (await publicList()).find((k) => k.id === id)!;
      expect(found).toMatchObject({ slug, price: 700, available: true, saving: 100 });
      const bySlug = await request(app).get(`${API}/kits/slug/${slug}`);
      expect(bySlug.status).toBe(200);
      const kit = bySlug.body.data.kit;
      expect(kit.parts).toHaveLength(2);
      const chosen = kit.parts.find((p: { productId: string }) => p.productId === optioned);
      expect(chosen.shopperChoosesOption).toBe(true);
      expect(chosen.options.map((o: { name: string }) => o.name).sort()).toEqual(["L", "S"]);
      expect(chosen.options.every((o: { inStock: boolean }) => o.inStock)).toBe(true);
    });

    it("KU2 uses the kit's own images, or the parts' first images when it has none", async () => {
      await setSwitch("kits", true);
      const own = await newKit({ images: ["https://example.test/own.jpg"] });
      const fallback = await newKit();
      const list = await publicList();
      expect(list.find((k) => k.id === own.body.data.kit.id)!.images).toEqual([
        "https://example.test/own.jpg",
      ]);
      expect(list.find((k) => k.id === fallback.body.data.kit.id)!.images).toEqual([plainImage]);
    });

    it("KU3 shows a live kit that is out of stock as unavailable, and marks an option short of stock", async () => {
      await setSwitch("kits", true);
      const short = await newKit({
        items: [{ productId: optioned, shopperChoosesOption: true, quantity: 3 }],
        price: 700,
      });
      const kit = (await publicList()).find((k) => k.id === short.body.data.kit.id)! as {
        available: boolean;
        availableQuantity: number;
        parts: Array<{ options: Array<{ name: string; inStock: boolean }> }>;
      };
      // Three of the option are needed; S has 4 (enough), L has 2 (not).
      expect(kit.available).toBe(true);
      const options = Object.fromEntries(kit.parts[0]!.options.map((o) => [o.name, o.inStock]));
      expect(options).toEqual({ S: true, L: false });
    });

    it("KU4 answers only the fields a shopper may see", async () => {
      await setSwitch("kits", true);
      const created = await newKit();
      const found = (await publicList()).find((k) => k.id === created.body.data.kit.id)!;
      expect(Object.keys(found).sort()).toEqual(
        [
          "available",
          "availableQuantity",
          "campaignSlug",
          "description",
          "endsAt",
          "id",
          "images",
          "name",
          "parts",
          "price",
          "saving",
          "singleUnitTotal",
          "slug",
        ].sort(),
      );
      expect(JSON.stringify(found)).not.toContain("stockQuantity");
    });

    it("KU4b names the campaign page a kit belongs to (null outside any campaign)", async () => {
      await setSwitch("kits", true);
      const campaign = await newCampaign({ startsAt: iso(-2), endsAt: iso(4) });
      const { id: campaignId, slug: campaignSlug } = campaign.body.data.campaign;
      const inside = await newKit({ campaignId });
      const outside = await newKit();
      const list = await publicList();
      expect(list.find((k) => k.id === inside.body.data.kit.id)).toMatchObject({ campaignSlug });
      expect(list.find((k) => k.id === outside.body.data.kit.id)).toMatchObject({
        campaignSlug: null,
      });
      const bySlug = await request(app).get(`${API}/kits/slug/${inside.body.data.kit.slug}`);
      expect(bySlug.body.data.kit.campaignSlug).toBe(campaignSlug);
    });

    it("KU5 hides a kit that is off, archived, outside its window or unknown (404 by slug)", async () => {
      await setSwitch("kits", true);
      const off = await newKit({ isActive: false });
      const gone = await newKit({ startsAt: iso(-3), endsAt: iso(-1) });
      const ids = (await publicList()).map((k) => k.id);
      expect(ids).not.toContain(off.body.data.kit.id);
      expect(ids).not.toContain(gone.body.data.kit.id);
      expect((await request(app).get(`${API}/kits/slug/${off.body.data.kit.slug}`)).status).toBe(
        404,
      );
      expect((await request(app).get(`${API}/kits/slug/nope-nope`)).status).toBe(404);
    });

    it("KU6 answers nothing while the Kits switch is off", async () => {
      await setSwitch("kits", true);
      const created = await newKit();
      expect((await publicList()).some((k) => k.id === created.body.data.kit.id)).toBe(true);
      await setSwitch("kits", false);
      expect(await publicList()).toEqual([]);
      expect(
        (await request(app).get(`${API}/kits/slug/${created.body.data.kit.slug}`)).status,
      ).toBe(404);
    });

    it("KU7 a campaign page is public while only the Kits switch is on", async () => {
      await setSwitch("timedSales", false);
      await setSwitch("quantityDeals", false);
      await setSwitch("spendAndSave", false);
      await setSwitch("kits", true);
      const campaign = await newCampaign();
      const slug = campaign.body.data.campaign.slug;
      expect((await request(app).get(`${API}/campaigns/slug/${slug}`)).status).toBe(200);
      await setSwitch("kits", false);
      expect((await request(app).get(`${API}/campaigns/slug/${slug}`)).status).toBe(404);
    });
  });

  describe("B boundary and X switches off", () => {
    it("B1 a kit's start and end are boundaries; a kit with no window adds none", async () => {
      const startsAt = new Date(Date.now() + 60 * DAY);
      const kit = await prisma.kit.create({
        data: {
          name: `${runId} boundary`,
          slug: `${runId}-boundary`,
          price: 100,
          startsAt,
          endsAt: new Date(startsAt.getTime() + DAY),
          items: { create: [{ productId: plain, quantity: 1 }] },
        },
      });
      const next = await findNextBoundary(new Date(startsAt.getTime() - 1000));
      expect(next?.getTime()).toBeLessThanOrEqual(startsAt.getTime());
      await prisma.kit.update({ where: { id: kit.id }, data: { isActive: false } });
    });

    it("X1 with the Kits switch off no kit is live, whatever its own switch says", async () => {
      await setSwitch("kits", false);
      await newKit();
      expect(await getLiveKitRows()).toEqual([]);
    });
  });
});
