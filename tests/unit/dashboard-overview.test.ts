/**
 * Dashboard overview (spec 048): "today" and the daily buckets are Karachi days (UTC+5), not the server's.
 * The database is stubbed; the service is exercised with fixed counts.
 */
import { jest, describe, it, expect } from "@jest/globals";

const counts = { receipts: 2, confirmed: 3, reviews: 0 };
jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    order: {
      count: jest.fn(async (args: { where: { status?: string } }) =>
        args.where.status === "PENDING" ? counts.receipts : counts.confirmed,
      ),
      aggregate: jest.fn(async (args: { where: { createdAt: { lt?: Date } } }) =>
        args.where.createdAt.lt
          ? { _count: 4, _sum: { total: 4000 } }
          : { _count: 5, _sum: { total: 6500 } },
      ),
      findMany: jest.fn(async () => [
        {
          id: "o1",
          orderNumber: "cuid1",
          displayNumber: "IBD-QK418",
          status: "CONFIRMED",
          paymentMethod: "COD",
          total: 1200,
          createdAt: new Date("2026-10-11T20:00:00Z"),
          shippingAddress: { fullName: "Sara Khan" },
          user: null,
          _count: { items: 2 },
        },
        {
          id: "o2",
          orderNumber: "cuid2",
          displayNumber: "IBD-AB123",
          status: "PENDING",
          paymentMethod: "BANK_TRANSFER",
          total: 900,
          createdAt: new Date("2026-10-11T18:00:00Z"),
          shippingAddress: {},
          user: { fullName: "Ali Raza" },
          _count: { items: 1 },
        },
      ]),
      count_: undefined,
    },
    orderItem: {
      findMany: jest.fn(async () => [{ orderId: "o1" }, { orderId: "o1" }, { orderId: "o9" }]),
      groupBy: jest.fn(async () => [
        { productId: "p1", productName: "Notebook", _sum: { quantity: 12 } },
      ]),
    },
    product: {
      findMany: jest.fn(async () => [
        { id: "a", name: "A", slug: "a", stockQuantity: 0, lowStockThreshold: 5 },
        { id: "b", name: "B", slug: "b", stockQuantity: 2, lowStockThreshold: 5 },
        { id: "c", name: "C", slug: "c", stockQuantity: 50, lowStockThreshold: 5 },
      ]),
    },
    user: { count: jest.fn(async () => 7) },
    // Spec 056 §7 — reviews waiting for moderation.
    review: { count: jest.fn(async () => counts.reviews) },
    // 2026-10-10 and 2026-10-11 have sales; the rest of the window is empty
    $queryRaw: jest.fn(async () => [
      { day: "2026-10-10", orders: 3n, revenue: "3000" },
      { day: "2026-10-11", orders: 5n, revenue: "6500" },
    ]),
  },
}));

const { getDashboardOverview, startOfKarachiDay, karachiDayLabel } =
  await import("@services/dashboard-overview.service.js");

describe("Karachi day helpers", () => {
  it('a UTC evening is already "tomorrow" in Karachi', () => {
    // 2026-10-11 20:00 UTC = 2026-10-12 01:00 PKT
    const at = new Date("2026-10-11T20:00:00Z");
    expect(karachiDayLabel(at)).toBe("2026-10-12");
    expect(startOfKarachiDay(at).toISOString()).toBe("2026-10-11T19:00:00.000Z");
  });
  it("4 am UTC is still the same Karachi day (9 am PKT)", () => {
    const at = new Date("2026-10-11T04:00:00Z");
    expect(karachiDayLabel(at)).toBe("2026-10-11");
    expect(startOfKarachiDay(at).toISOString()).toBe("2026-10-10T19:00:00.000Z");
  });
});

describe("getDashboardOverview", () => {
  const now = new Date("2026-10-11T20:00:00Z"); // 2026-10-12 01:00 in Karachi

  it("reports what needs attention", async () => {
    const o = await getDashboardOverview(7, now);
    expect(o.attention).toEqual({
      receiptsToVerify: 2,
      newOrders: 3,
      giftWrapsToDo: 2,
      lowStock: 1,
      outOfStock: 1,
      reviewsPending: 0,
    });
  });

  it("counts reviews waiting for moderation (spec 056 §7)", async () => {
    counts.reviews = 4;
    try {
      const o = await getDashboardOverview(7, now);
      expect(o.attention.reviewsPending).toBe(4);
    } finally {
      counts.reviews = 0;
    }
  });

  it("compares today with yesterday", async () => {
    const o = await getDashboardOverview(7, now);
    expect(o.today).toEqual({
      orders: 5,
      revenue: 6500,
      yesterdayOrders: 4,
      yesterdayRevenue: 4000,
    });
  });

  it("returns one bucket per day, empty days as zero, ending on today (Karachi)", async () => {
    const o = await getDashboardOverview(7, now);
    expect(o.trend).toHaveLength(7);
    expect(o.trend.map((d) => d.date)).toEqual([
      "2026-10-06",
      "2026-10-07",
      "2026-10-08",
      "2026-10-09",
      "2026-10-10",
      "2026-10-11",
      "2026-10-12",
    ]);
    expect(o.trend[4]).toEqual({ date: "2026-10-10", orders: 3, revenue: 3000 });
    expect(o.trend[0]).toEqual({ date: "2026-10-06", orders: 0, revenue: 0 });
    expect((await getDashboardOverview(30, now)).trend).toHaveLength(30);
  });

  it("names customers (account, then shipping name, then Guest) and lists recent orders with the short number", async () => {
    const o = await getDashboardOverview(7, now);
    expect(o.recentOrders.map((r) => [r.displayNumber, r.customerName, r.itemCount])).toEqual([
      ["IBD-QK418", "Sara Khan", 2],
      ["IBD-AB123", "Ali Raza", 1],
    ]);
  });

  it("lists best sellers, low stock (emptiest first) and the account count", async () => {
    const o = await getDashboardOverview(7, now);
    expect(o.topProducts).toEqual([{ productId: "p1", name: "Notebook", quantity: 12 }]);
    expect(o.lowStockProducts.map((p) => p.id)).toEqual(["a", "b"]);
    expect(o.customers.registeredAccounts).toBe(7);
  });
});
