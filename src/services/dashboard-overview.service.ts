import { Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import { WRAP_TODO_ORDER_STATUSES, wrapTodoItemWhere } from "@utils/gift-wrap.js";
import {
  orderCustomerName,
  orderFilterWhere,
  REVENUE_STATUSES,
  type OrderFilter,
} from "@services/order-filters.js";
import { DAY_MS, karachiDayLabel, startOfKarachiDay } from "@utils/karachi-time.js";

/**
 * Everything the admin dashboard shows, in one call (spec 048 §3): what needs attention *now* (all-time, not
 * limited to a reporting period), today against yesterday, a 7/30-day trend, the latest orders, best sellers
 * and the products running out.
 *
 * "Today" and the daily buckets are **Karachi days** (UTC+5, no daylight saving) — the server runs in UTC in
 * production, where a plain `new Date()` day would roll over at 5 am for the shop owner.
 */

// The Karachi day helpers live in `utils/karachi-time.ts`; re-exported for the callers that import them from here.
export { startOfKarachiDay, karachiDayLabel };

interface DayRow {
  day: string;
  orders: bigint;
  revenue: Prisma.Decimal | null;
}

export type TrendDays = 7 | 30;

const latestOrders = (where: Prisma.OrderWhereInput) =>
  ({
    where,
    take: 8,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      orderNumber: true,
      displayNumber: true,
      status: true,
      paymentMethod: true,
      paymentStatus: true,
      total: true,
      createdAt: true,
      shippingAddress: true,
      user: { select: { fullName: true } },
      _count: { select: { items: true } },
    },
  }) satisfies Prisma.OrderFindManyArgs;

const toOrderRow = (o: Prisma.OrderGetPayload<ReturnType<typeof latestOrders>>) => ({
  id: o.id,
  orderNumber: o.orderNumber,
  displayNumber: o.displayNumber,
  status: o.status,
  paymentMethod: o.paymentMethod,
  paymentStatus: o.paymentStatus,
  total: Number(o.total),
  itemCount: o._count.items,
  customerName: orderCustomerName(o),
  createdAt: o.createdAt,
});

/** The dashboard's order list for a filter: how many match, what they add up to, and the newest few (spec 064). */
export const getDashboardOrders = async (filter: OrderFilter) => {
  const where = orderFilterWhere(filter);
  const [totals, orders] = await Promise.all([
    prisma.order.aggregate({ where, _sum: { total: true }, _count: true }),
    prisma.order.findMany(latestOrders(where)),
  ]);
  return {
    count: totals._count,
    total: Number(totals._sum.total ?? 0),
    orders: orders.map(toOrderRow),
  };
};

export const getDashboardOverview = async (days: TrendDays = 7, now: Date = new Date()) => {
  const todayStart = startOfKarachiDay(now);
  const yesterdayStart = new Date(todayStart.getTime() - DAY_MS);
  const trendStart = new Date(todayStart.getTime() - (days - 1) * DAY_MS);
  const monthAgo = new Date(todayStart.getTime() - 29 * DAY_MS);

  const [
    receiptsToVerify,
    newOrders,
    toWrapRows,
    activeProducts,
    todayAgg,
    yesterdayAgg,
    trendRows,
    recent,
    top,
    registeredAccounts,
    guestOrders30d,
    pendingReviews,
  ] = await Promise.all([
    // Bank transfers waiting for the receipt to be checked
    prisma.order.count({ where: { status: "PENDING", paymentMethod: "BANK_TRANSFER" } }),
    // Confirmed (COD placed, or payment approved) and not yet picked up for packing
    prisma.order.count({ where: { status: "CONFIRMED" } }),
    // Gift-wrapped lines not wrapped yet, on orders still to be sent out
    prisma.orderItem.findMany({
      where: { ...wrapTodoItemWhere, order: { status: { in: [...WRAP_TODO_ORDER_STATUSES] } } },
      select: { orderId: true },
    }),
    prisma.product.findMany({
      where: { isActive: true },
      select: { id: true, name: true, slug: true, stockQuantity: true, lowStockThreshold: true },
    }),
    prisma.order.aggregate({
      where: { status: { in: [...REVENUE_STATUSES] }, createdAt: { gte: todayStart } },
      _sum: { total: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: {
        status: { in: [...REVENUE_STATUSES] },
        createdAt: { gte: yesterdayStart, lt: todayStart },
      },
      _sum: { total: true },
      _count: true,
    }),
    prisma.$queryRaw<DayRow[]>(Prisma.sql`
      -- "createdAt" is timestamp-without-time-zone holding UTC, so +5h is the Karachi wall clock whatever the session zone
      SELECT to_char("createdAt" + interval '5 hours', 'YYYY-MM-DD') AS day,
             COUNT(*) AS orders,
             COALESCE(SUM("total"), 0) AS revenue
      FROM "orders"
      WHERE "createdAt" >= ${trendStart}
        AND "status" IN ('DELIVERED', 'PROCESSING', 'SHIPPED', 'CONFIRMED')
      GROUP BY 1
    `),
    prisma.order.findMany(latestOrders({})),
    prisma.orderItem.groupBy({
      by: ["productId", "productName"],
      _sum: { quantity: true },
      where: { order: { status: { in: [...REVENUE_STATUSES] }, createdAt: { gte: monthAgo } } },
      orderBy: { _sum: { quantity: "desc" } },
      take: 5,
    }),
    prisma.user.count({ where: { role: "USER" } }),
    prisma.order.count({ where: { userId: null, createdAt: { gte: monthAgo } } }),
    // Spec 056 §7 — reviews waiting for moderation.
    prisma.review.count({ where: { status: "PENDING" } }),
  ]);

  const byDay = new Map(
    trendRows.map((r) => [r.day, { orders: Number(r.orders), revenue: Number(r.revenue ?? 0) }]),
  );
  const trend = Array.from({ length: days }, (_, i) => {
    const label = karachiDayLabel(new Date(trendStart.getTime() + i * DAY_MS));
    return {
      date: label,
      orders: byDay.get(label)?.orders ?? 0,
      revenue: byDay.get(label)?.revenue ?? 0,
    };
  });

  const lowStock = activeProducts
    .filter((p) => p.stockQuantity <= p.lowStockThreshold)
    .sort((a, b) => a.stockQuantity - b.stockQuantity);

  return {
    attention: {
      receiptsToVerify,
      newOrders,
      giftWrapsToDo: new Set(toWrapRows.map((r) => r.orderId)).size,
      lowStock: lowStock.filter((p) => p.stockQuantity > 0).length,
      outOfStock: lowStock.filter((p) => p.stockQuantity <= 0).length,
      reviewsPending: pendingReviews,
    },
    today: {
      orders: todayAgg._count,
      revenue: Number(todayAgg._sum.total ?? 0),
      yesterdayOrders: yesterdayAgg._count,
      yesterdayRevenue: Number(yesterdayAgg._sum.total ?? 0),
    },
    trend,
    recentOrders: recent.map(toOrderRow),
    topProducts: top.map((t) => ({
      productId: t.productId,
      name: t.productName,
      quantity: t._sum.quantity ?? 0,
    })),
    lowStockProducts: lowStock.slice(0, 5),
    customers: { registeredAccounts, guestOrdersLast30Days: guestOrders30d },
  };
};
