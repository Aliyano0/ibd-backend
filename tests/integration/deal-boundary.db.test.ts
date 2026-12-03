/**
 * Spec 057 §7.3 — starting and ending on time, against a real database.
 *
 * Covers: the next boundary is the earliest future start or end of a live-able deal or campaign; a boundary
 * that passed while the API was down is handled once on the next start (catch-up); with nothing due nothing runs;
 * a boundary refreshes the listing prices. Local test database only (`describeDb`).
 */
import { beforeAll, afterAll, afterEach, jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import {
  LAST_BOUNDARY_KEY,
  findNextBoundary,
  handleDueBoundaries,
} from "@services/deal-boundary.service.js";
import { refreshListingPrices } from "@services/listing-price.service.js";
import { clearStoreSettingsCache } from "@services/store-settings.service.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import {
  DEAL_LOCK_WAIT_MS,
  acquireDealStateLock,
  releaseDealStateLock,
} from "../helpers/shared-deal-state-lock.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("deal-boundary.db");

const HOUR = 60 * 60 * 1000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR);

describeDb("Deal boundaries (spec 057 §7.3)", () => {
  const runId = `bnd${Date.now().toString(36)}`;
  let productId = "";
  let savedLast: string | null = null;
  let savedSwitch: string | null = null;

  const makeSale = (name: string, startsAt: Date, endsAt: Date | null, extra = {}) =>
    prisma.sale.create({
      data: {
        name: `${runId} ${name}`,
        discountType: "PERCENTAGE",
        value: 20,
        targets: { products: [productId] },
        startsAt,
        endsAt,
        ...extra,
      },
    });
  const setLast = (date: Date | null) =>
    date
      ? prisma.storeSetting.upsert({
          where: { key: LAST_BOUNDARY_KEY },
          create: { key: LAST_BOUNDARY_KEY, value: date.toISOString() },
          update: { value: date.toISOString() },
        })
      : prisma.storeSetting.deleteMany({ where: { key: LAST_BOUNDARY_KEY } });
  const readLastValue = async () =>
    (await prisma.storeSetting.findUnique({ where: { key: LAST_BOUNDARY_KEY } }))?.value ?? null;

  // Take turns with the other deal suites: they share the global deal switches (see the helper).
  beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS);

  beforeAll(async () => {
    await DatabaseClient.connect();
    savedLast = await readLastValue();
    savedSwitch =
      (await prisma.storeSetting.findUnique({ where: { key: "feature.timed_sales" } }))?.value ??
      null;
    await prisma.storeSetting.upsert({
      where: { key: "feature.timed_sales" },
      create: { key: "feature.timed_sales", value: "true" },
      update: { value: "true" },
    });
    clearStoreSettingsCache();
    const product = await prisma.product.create({
      data: {
        name: `${runId} p`,
        slug: `${runId}-p`,
        sku: `${runId}-sku`,
        price: 1000,
        stockQuantity: 5,
      },
    });
    productId = product.id;
  });

  afterEach(async () => {
    await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
    await prisma.campaign.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.product.update({ where: { id: productId }, data: { currentPrice: null } });
  });

  afterAll(async () => {
    try {
      await prisma.sale.deleteMany({ where: { name: { startsWith: runId } } });
      await prisma.campaign.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.product.deleteMany({ where: { id: productId } });
      if (savedLast === null) await setLast(null);
      else
        await prisma.storeSetting.update({
          where: { key: LAST_BOUNDARY_KEY },
          data: { value: savedLast },
        });
      if (savedSwitch === null) {
        await prisma.storeSetting.deleteMany({ where: { key: "feature.timed_sales" } });
      } else {
        await prisma.storeSetting.update({
          where: { key: "feature.timed_sales" },
          data: { value: savedSwitch },
        });
      }
      clearStoreSettingsCache();
    } finally {
      await DatabaseClient.disconnect();
      await releaseDealStateLock();
    }
  });

  describe("findNextBoundary", () => {
    it("is the earliest future start or end, whichever comes first", async () => {
      await makeSale("a", at(5), at(9));
      await makeSale("b", at(-2), at(3)); // running; ends in 3 h
      const next = await findNextBoundary(new Date());
      expect(Math.abs((next as Date).getTime() - at(3).getTime())).toBeLessThan(2000);
    });

    it("counts a campaign's own start and end", async () => {
      await prisma.campaign.create({
        data: { name: `${runId} c`, slug: `${runId}-c`, startsAt: at(1), endsAt: at(20) },
      });
      await makeSale("late", at(8), at(12));
      const next = await findNextBoundary(new Date());
      expect(Math.abs((next as Date).getTime() - at(1).getTime())).toBeLessThan(2000);
    });

    it("ignores switched-off and archived deals and times already past", async () => {
      await makeSale("off", at(2), at(4), { isActive: false });
      await makeSale("archived", at(2), at(4), { archivedAt: new Date() });
      await makeSale("past", at(-9), at(-5));
      expect(await findNextBoundary(new Date())).toBeNull();
    });

    it("an open-ended deal has a start but no end boundary", async () => {
      await makeSale("open", at(-1), null);
      expect(await findNextBoundary(new Date())).toBeNull();
    });

    it("looks after the given moment, not after now", async () => {
      await makeSale("x", at(-6), at(-3));
      const found = await findNextBoundary(at(-10));
      expect(Math.abs((found as Date).getTime() - at(-6).getTime())).toBeLessThan(2000);
      expect(await findNextBoundary(at(-2))).toBeNull();
    });
  });

  describe("handleDueBoundaries", () => {
    it("records the moment and does nothing the first time (nothing was missed)", async () => {
      await setLast(null);
      await makeSale("s", at(-3), at(-1));
      expect(await handleDueBoundaries(new Date())).toBe(false);
      expect(await readLastValue()).not.toBeNull();
    });

    it("catches up once on a boundary missed while down, then stays quiet", async () => {
      await setLast(at(-5)); // last handled five hours ago
      await makeSale("s", at(-3), at(8)); // it started three hours ago
      const now = new Date();
      expect(await handleDueBoundaries(now)).toBe(true);
      expect(new Date((await readLastValue()) as string).getTime()).toBe(now.getTime());
      expect(await handleDueBoundaries(new Date())).toBe(false);
    });

    it("does nothing while the next boundary is still in the future", async () => {
      await setLast(new Date());
      await makeSale("s", at(3), at(6));
      const before = await readLastValue();
      expect(await handleDueBoundaries(new Date())).toBe(false);
      expect(await readLastValue()).toBe(before);
    });

    it("a boundary refreshes the listing price: on at the start, off at the end", async () => {
      await setLast(at(-5));
      const sale = await makeSale("s", at(-3), at(8));
      await handleDueBoundaries(new Date());
      expect(
        Number((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).currentPrice),
      ).toBe(800);

      // The sale ends: the end passes while "down", the next handling clears it.
      await prisma.sale.update({ where: { id: sale.id }, data: { endsAt: at(-0.01) } });
      await setLast(at(-1));
      await handleDueBoundaries(new Date());
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).currentPrice,
      ).toBeNull();
    });
  });

  describe("refreshListingPrices", () => {
    it("sets a changed price once and clears it when the sale goes", async () => {
      const sale = await makeSale("s", at(-1), at(5));
      expect(await refreshListingPrices()).toMatchObject({ set: 1 });
      expect(await refreshListingPrices()).toMatchObject({ set: 0 }); // nothing changed, nothing rewritten
      await prisma.sale.update({ where: { id: sale.id }, data: { isActive: false } });
      expect((await refreshListingPrices()).cleared).toBeGreaterThanOrEqual(1);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).currentPrice,
      ).toBeNull();
    });

    it("clears every listing price while Timed sales is off", async () => {
      await makeSale("s", at(-1), at(5));
      await refreshListingPrices();
      await prisma.storeSetting.update({
        where: { key: "feature.timed_sales" },
        data: { value: "false" },
      });
      clearStoreSettingsCache();
      await refreshListingPrices();
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).currentPrice,
      ).toBeNull();
      await prisma.storeSetting.update({
        where: { key: "feature.timed_sales" },
        data: { value: "true" },
      });
      clearStoreSettingsCache();
    });
  });
});
