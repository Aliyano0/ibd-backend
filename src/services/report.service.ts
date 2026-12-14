/**
 * The admin Reports page (spec 064, storefront 062): sales, customers and inventory, on screen and as CSV.
 *
 * Revenue follows `REVENUE_STATUSES`, as the dashboard does, so a report and the dashboard agree for the same days.
 */
import { prisma } from "@config/database.js";
import { karachiDayLabel, PKT_OFFSET_MS, reportPeriodStart } from "@utils/karachi-time.js";
import { toCsv } from "@utils/csv.js";
import {
  isCollected,
  isRevenueStatus,
  orderCustomerName,
  orderFilterWhere,
  REVENUE_STATUSES,
} from "@services/order-filters.js";
import type { ReportsQuery } from "@validators/admin.validator.js";

const rangeOf = ({ period, startDate, endDate }: ReportsQuery) => {
  const now = new Date();
  return { from: startDate ?? reportPeriodStart(period, now), to: endDate ?? now };
};

const countBy = <T extends string>(values: T[]): Record<string, number> =>
  values.reduce<Record<string, number>>((counts, value) => {
    counts[value] = (counts[value] ?? 0) + 1;
    return counts;
  }, {});

const sum = (values: number[]): number =>
  Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;

export const generateSalesReport = async (query: ReportsQuery) => {
  const { from, to } = rangeOf(query);
  const found = await prisma.order.findMany({
    where: { createdAt: { gte: from, lte: to }, ...orderFilterWhere(query) },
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
      user: { select: { id: true, fullName: true, email: true } },
      _count: { select: { items: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const orders = found.map((order) => ({
    id: order.id,
    orderNumber: order.orderNumber,
    displayNumber: order.displayNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    totalAmount: Number(order.total),
    customer: order.user,
    customerName: orderCustomerName(order),
    itemCount: order._count.items,
    createdAt: order.createdAt,
  }));

  const sales = orders.filter((order) => isRevenueStatus(order.status));
  const totalRevenue = sum(sales.map((order) => order.totalAmount));
  const collected = sum(
    sales.filter((order) => isCollected(order.paymentStatus)).map((order) => order.totalAmount),
  );

  return {
    period: query.period,
    dateRange: { from, to },
    summary: {
      /** Every order found, whatever its status */
      totalOrders: orders.length,
      /** The orders revenue and the average are made of */
      revenueOrders: sales.length,
      totalRevenue,
      averageOrderValue: sales.length > 0 ? totalRevenue / sales.length : 0,
      /** The part of the revenue already paid, and the part still to come */
      collected,
      uncollected: sum([totalRevenue, -collected]),
      ordersByStatus: countBy(orders.map((order) => order.status)),
      ordersByPaymentMethod: countBy(orders.map((order) => order.paymentMethod)),
    },
    orders,
  };
};

const stockStatus = (stock: number, lowAt: number) =>
  stock <= 0 ? "OUT_OF_STOCK" : stock <= lowAt ? "LOW_STOCK" : "IN_STOCK";

export const generateInventoryReport = async () => {
  const found = await prisma.product.findMany({
    where: { isActive: true },
    select: {
      id: true,
      name: true,
      sku: true,
      price: true,
      stockQuantity: true,
      lowStockThreshold: true,
      categories: { select: { category: { select: { name: true } } } },
    },
    orderBy: { name: "asc" },
  });

  const products = found.map((product) => ({
    id: product.id,
    name: product.name,
    sku: product.sku,
    category: product.categories.map((entry) => entry.category.name).join(", ") || "Uncategorized",
    price: Number(product.price),
    stockQuantity: product.stockQuantity,
    lowStockThreshold: product.lowStockThreshold,
    stockValue: Number(product.price) * product.stockQuantity,
    status: stockStatus(product.stockQuantity, product.lowStockThreshold),
  }));

  return {
    summary: {
      totalProducts: products.length,
      totalStockValue: sum(products.map((product) => product.stockValue)),
      lowStockProducts: products.filter((product) => product.status === "LOW_STOCK").length,
      outOfStockProducts: products.filter((product) => product.status === "OUT_OF_STOCK").length,
    },
    products,
  };
};

export const generateCustomerReport = async (query: ReportsQuery) => {
  const { from, to } = rangeOf(query);
  const salesInRange = {
    createdAt: { gte: from, lte: to },
    status: { in: [...REVENUE_STATUSES] },
  };
  const [accounts, guests] = await Promise.all([
    prisma.user.findMany({
      where: { role: "USER" },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneNumber: true,
        isActive: true,
        createdAt: true,
        orders: { where: salesInRange, select: { total: true } },
        _count: { select: { orders: true, reviews: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    // Most of the shop's orders come without an account: say what this list leaves out
    prisma.order.aggregate({
      where: { ...salesInRange, userId: null },
      _sum: { total: true },
      _count: true,
    }),
  ]);

  const customers = accounts
    .map((account) => {
      const totalSpent = sum(account.orders.map((order) => Number(order.total)));
      const ordersInPeriod = account.orders.length;
      return {
        id: account.id,
        fullName: account.fullName,
        email: account.email,
        phoneNumber: account.phoneNumber,
        isActive: account.isActive,
        totalOrders: account._count.orders,
        ordersInPeriod,
        totalReviews: account._count.reviews,
        totalSpent,
        averageOrderValue: ordersInPeriod > 0 ? totalSpent / ordersInPeriod : 0,
        joinedAt: account.createdAt,
      };
    })
    .sort((a, b) => b.totalSpent - a.totalSpent);

  return {
    period: query.period,
    dateRange: { from, to },
    summary: {
      totalCustomers: customers.length,
      activeCustomers: customers.filter((customer) => customer.isActive).length,
      customersWithOrders: customers.filter((customer) => customer.ordersInPeriod > 0).length,
      totalRevenue: sum(customers.map((customer) => customer.totalSpent)),
      guestOrders: guests._count,
      guestRevenue: Number(guests._sum.total ?? 0),
    },
    customers,
  };
};

// ─── CSV ────────────────────────────────────────────────────────────────

/** "2026-12-01 14:05", Karachi time */
const karachiTime = (at: Date): string =>
  new Date(at.getTime() + PKT_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
const money = (value: number): number => Math.round(value * 100) / 100;

/** The report as a file. It holds every row the filters leave, not one page of them. */
export const reportCsv = async (
  query: ReportsQuery,
): Promise<{ filename: string; csv: string }> => {
  if (query.type === "inventory") {
    const { products } = await generateInventoryReport();
    return {
      filename: `inventory-${karachiDayLabel(new Date())}.csv`,
      csv: toCsv(
        ["Product", "SKU", "Category", "Price", "Stock", "Low stock at", "Stock value", "Status"],
        products
          .filter((product) => !query.stockStatus || product.status === query.stockStatus)
          .map((product) => [
            product.name,
            product.sku,
            product.category,
            product.price,
            product.stockQuantity,
            product.lowStockThreshold,
            money(product.stockValue),
            product.status,
          ]),
      ),
    };
  }

  const { from, to } = rangeOf(query);
  const filename = `${query.type}-${karachiDayLabel(from)}_${karachiDayLabel(to)}.csv`;

  if (query.type === "customers") {
    const { customers } = await generateCustomerReport(query);
    return {
      filename,
      csv: toCsv(
        [
          "Name",
          "Email",
          "Phone",
          "Orders in period",
          "All orders",
          "Spent in period",
          "Average order",
          "Joined",
        ],
        customers
          .filter((customer) => !query.onlyWithOrders || customer.ordersInPeriod > 0)
          .map((customer) => [
            customer.fullName,
            customer.email,
            customer.phoneNumber,
            customer.ordersInPeriod,
            customer.totalOrders,
            customer.totalSpent,
            money(customer.averageOrderValue),
            karachiDayLabel(customer.joinedAt),
          ]),
      ),
    };
  }

  const { orders } = await generateSalesReport(query);
  return {
    filename,
    csv: toCsv(
      ["Order", "Date", "Customer", "Status", "Payment method", "Payment status", "Items", "Total"],
      orders.map((order) => [
        order.displayNumber,
        karachiTime(order.createdAt),
        order.customerName,
        order.status,
        order.paymentMethod,
        order.paymentStatus,
        order.itemCount,
        order.totalAmount,
      ]),
    ),
  };
};
