/**
 * Spec 057 phase 1 — timed sales and campaigns, against a real database.
 *
 * Covers the rules the admin dashboard and the storefront depend on:
 * a live sale prices a targeted product, a sale outside its window / switched
 * off / in an inactive campaign is not live, the preview reports the products a
 * sale would change, and a sale cannot sit outside its campaign's window.
 *
 * Local test database only (`describeDb`); no mailer, XPay or Cloudinary.
 */
import { beforeAll, afterAll, afterEach, jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { createSale, previewSale, switchSale } from "@services/sale.service.js";
import { createCampaign, switchCampaign } from "@services/campaign.service.js";
import { getLiveSales, priceItem } from "@services/pricing.service.js";
import { clearStoreSettingsCache } from "@services/store-settings.service.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import {
  DEAL_LOCK_WAIT_MS,
  acquireDealStateLock,
  releaseDealStateLock,
} from "../helpers/shared-deal-state-lock.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("campaign-sale.db");

const FAR_PAST = new Date("2020-01-01T00:00:00.000Z");
const FAR_FUTURE = new Date("2099-01-01T00:00:00.000Z");

describeDb("Timed sales and campaigns (spec 057 phase 1)", () => {
  const runId = `sale${Date.now().toString(36)}`;
  let categoryId = "";
  let productId = "";
  let campaignId = "";

  // Take turns with the other deal suites: they share the global deal switches (see the helper).
  beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS);

  beforeAll(async () => {
    await DatabaseClient.connect();

    const category = await prisma.category.create({
      data: { name: `${runId} category`, slug: `${runId}-category` },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        name: `${runId} product`,
        slug: `${runId}-product`,
        sku: `${runId}-sku`,
        price: 1000,
        stockQuantity: 10,
      },
    });
    productId = product.id;

    await prisma.productCategory.create({
      data: { productId, categoryId },
    });
  });

  afterEach(async () => {
    // The deal-boundary suite asks for the next boundary across the whole table, so nothing of ours stays switched
    // on between tests when the suites run side by side.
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
      await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.campaign.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.productCategory.deleteMany({ where: { productId } });
      await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
      clearStoreSettingsCache();
    } finally {
      await DatabaseClient.disconnect();
      await releaseDealStateLock();
    }
  });

  it("prices a product that a live category sale targets", async () => {
    const sale = await createSale({
      name: `${runId} 20% off notebooks`,
      discountType: "PERCENTAGE",
      value: 20,
      targets: { categories: [categoryId] },
      startsAt: FAR_PAST,
      endsAt: FAR_FUTURE,
    });
    expect(sale.affectedProductCount).toBe(1);

    const live = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
    expect(live.map((s) => s.id)).toContain(sale.id);

    const priced = priceItem(1000, live);
    expect(priced.unitPrice).toBe(800);
    expect(priced.dealName).toBe(sale.name);
  });

  it("previews the affected products, old price, new price and savings", async () => {
    // Its own live sale on the product, so the overlap below does not depend on what an earlier test left on.
    const existing = await createSale({
      name: `${runId} existing overlap`,
      discountType: "PERCENTAGE",
      value: 5,
      targets: { products: [productId] },
      startsAt: FAR_PAST,
      endsAt: FAR_FUTURE,
    });
    const preview = await previewSale({
      name: `${runId} preview`,
      discountType: "FIXED_AMOUNT",
      value: 250,
      targets: { products: [productId] },
      startsAt: FAR_PAST,
      endsAt: FAR_FUTURE,
    });

    const affected = preview.affectedProducts.find((p) => p.productId === productId);
    expect(affected).toBeDefined();
    expect(affected!.oldPrice).toBe(1000);
    expect(affected!.newPrice).toBe(750);
    expect(affected!.savings).toBe(250);
    expect(
      preview.overlappingSales.some((o) => o.productId === productId && o.saleId === existing.id),
    ).toBe(true);
  });

  it("does not consider a sale live before it starts or after it ends", async () => {
    const future = await createSale({
      name: `${runId} future`,
      discountType: "PERCENTAGE",
      value: 10,
      targets: { products: [productId] },
      startsAt: new Date(Date.now() + 60 * 60 * 1000),
      endsAt: FAR_FUTURE,
    });
    const ended = await createSale({
      name: `${runId} ended`,
      discountType: "PERCENTAGE",
      value: 10,
      targets: { products: [productId] },
      startsAt: FAR_PAST,
      endsAt: new Date(Date.now() - 60 * 60 * 1000),
    });

    const live = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
    const ids = live.map((s) => s.id);
    expect(ids).not.toContain(future.id);
    expect(ids).not.toContain(ended.id);
  });

  it("drops a sale from live pricing when it is switched off", async () => {
    const sale = await createSale({
      name: `${runId} switched off`,
      discountType: "PERCENTAGE",
      value: 15,
      targets: { products: [productId] },
      startsAt: FAR_PAST,
      endsAt: FAR_FUTURE,
    });

    let live = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
    expect(live.map((s) => s.id)).toContain(sale.id);

    await switchSale(sale.id, false);

    live = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
    expect(live.map((s) => s.id)).not.toContain(sale.id);
  });

  it("does not consider a sale live while its campaign is inactive", async () => {
    const campaign = await createCampaign({
      name: `${runId} campaign`,
      slug: `${runId}-campaign`,
      startsAt: FAR_PAST,
      endsAt: FAR_FUTURE,
    });
    campaignId = campaign.id;

    const sale = await createSale({
      name: `${runId} in campaign`,
      discountType: "PERCENTAGE",
      value: 10,
      targets: { products: [productId] },
      startsAt: FAR_PAST,
      endsAt: FAR_FUTURE,
      campaignId,
    });

    let live = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
    expect(live.map((s) => s.id)).toContain(sale.id);

    await switchCampaign(campaignId, false);

    live = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
    expect(live.map((s) => s.id)).not.toContain(sale.id);
  });

  it("refuses a sale that starts before its campaign", async () => {
    const campaign = await createCampaign({
      name: `${runId} later campaign`,
      slug: `${runId}-later-campaign`,
      startsAt: new Date(Date.now() + 10 * 60 * 1000),
      endsAt: FAR_FUTURE,
    });

    await expect(
      createSale({
        name: `${runId} too early`,
        discountType: "PERCENTAGE",
        value: 10,
        targets: { products: [productId] },
        startsAt: new Date(),
        endsAt: FAR_FUTURE,
        campaignId: campaign.id,
      }),
    ).rejects.toThrow(/before its campaign starts/);
  });
});
