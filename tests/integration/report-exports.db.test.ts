/**
 * Spec 064: what the Reports page and the dashboard's order filters count, and the CSV files.
 * Local test database only. The orders are in March 1998, where no other suite makes any.
 */
import express from "express";
import request from "supertest";
import crypto from "crypto";
import { jest, it, expect, beforeAll, afterAll } from "@jest/globals";
import type { OrderStatus, PaymentMethod, PaymentStatus } from "@prisma/client";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import { USER_ROLES } from "@utils/constants.js";
import { errorHandler } from "@middleware/error.middleware.js";
import { requestIdMiddleware } from "@middleware/logging.middleware.js";
import adminRoutes from "@routes/admin.routes.js";
import orderRoutes from "@routes/order.routes.js";

jest.setTimeout(60_000);
const SUITE = "report-exports.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const run = `064x${crypto.randomBytes(4).toString("hex")}`;
  const DAYS = "startDate=1998-03-01&endDate=1998-03-31";
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use("/admin", adminRoutes);
  app.use(orderRoutes);
  app.use(errorHandler);

  let admin: TestUser;
  let moderator: TestUser;
  let buyer: TestUser;

  // name, status, payment method, payment status, total, has an account
  const ORDERS: Array<[string, OrderStatus, PaymentMethod, PaymentStatus, number, boolean]> = [
    ["a", "DELIVERED", "COD", "PAID", 1000, true],
    ["b", "DELIVERED", "COD", "PENDING", 500, true],
    ["c", "CONFIRMED", "BANK_TRANSFER", "PAID", 300, false],
    ["d", "PENDING", "BANK_TRANSFER", "PENDING", 70, false],
    ["e", "CANCELLED", "COD", "PENDING", 9000, true],
    ["f", "PAYMENT_REJECTED", "BANK_TRANSFER", "FAILED", 40, false],
  ];

  beforeAll(async () => {
    admin = await createTestUser(USER_ROLES.ADMIN, `${run}-admin@example.test`);
    moderator = await createTestUser(USER_ROLES.MODERATOR, `${run}-mod@example.test`);
    buyer = await createTestUser(USER_ROLES.USER, `${run}-buyer@example.test`);
    await prisma.user.update({ where: { id: buyer.id }, data: { phoneNumber: "+923001234567" } });
    const address = JSON.stringify({ fullName: "=Guest, Person" });
    for (const [i, entry] of ORDERS.entries()) {
      const [name, status, paymentMethod, paymentStatus, total, account] = entry;
      await prisma.order.create({
        data: {
          orderNumber: `${run}-${name}`,
          displayNumber: `${run}-${name}`,
          userId: account ? buyer.id : null,
          status,
          paymentMethod,
          paymentStatus,
          subtotal: total,
          total,
          shippingAddress: address,
          billingAddress: address,
          createdAt: new Date(Date.UTC(1998, 2, 10 + i, 20, 30)),
        },
      });
    }
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { orderNumber: { startsWith: run } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: run } } });
    await DatabaseClient.disconnect();
  });

  const get = (path: string, user = admin) =>
    request(app).get(`/admin${path}`).set("Authorization", user.bearer);
  const names = (orders: Array<{ orderNumber: string }>) =>
    orders.map((o) => o.orderNumber.replace(`${run}-`, "")).sort();
  const rows = (text: string) =>
    text
      .replace(/^\uFEFF/, "")
      .trimEnd()
      .split("\r\n");

  it("sales: only confirmed, processing, shipped and delivered orders are revenue", async () => {
    const res = await get(`/reports?type=sales&${DAYS}`);
    expect(res.body.data.summary).toEqual({
      totalOrders: 6,
      revenueOrders: 3,
      totalRevenue: 1800,
      averageOrderValue: 600,
      collected: 1300,
      uncollected: 500,
      ordersByStatus: {
        DELIVERED: 2,
        CONFIRMED: 1,
        PENDING: 1,
        CANCELLED: 1,
        PAYMENT_REJECTED: 1,
      },
      ordersByPaymentMethod: { COD: 3, BANK_TRANSFER: 3 },
    });
  });

  it("agrees with the dashboard's figures for the same days", async () => {
    const stats = await get(`/dashboard/stats?${DAYS}`);
    expect(stats.body.data.revenue.total).toBe(1800);
  });

  it.each([
    ["payment=collected", ["a", "c"]],
    // Closed orders are not waiting for money, whatever their payment says
    ["payment=uncollected", ["b", "d"]],
    ["payment=uncollected&paymentMethod=COD", ["b"]],
    ["payment=uncollected&status=CANCELLED", []],
    ["status=DELIVERED", ["a", "b"]],
    ["paymentMethod=BANK_TRANSFER", ["c", "d", "f"]],
  ])("filter %s means the same in the report and the order list", async (filter, expected) => {
    const report = await get(`/reports?type=sales&${DAYS}&${filter}`);
    expect(names(report.body.data.orders)).toEqual(expected);
    const list = await get(`/orders?limit=100&${DAYS}&${filter}`);
    expect(names(list.body.data.orders)).toEqual(expected);
  });

  it("dashboard orders: counts and adds up every match, lists the newest, names guests", async () => {
    const before = (await get("/dashboard/orders?payment=uncollected&paymentMethod=COD")).body.data;
    const extra = await prisma.order.create({
      data: {
        orderNumber: `${run}-now`,
        displayNumber: `${run}-now`,
        status: "SHIPPED",
        paymentMethod: "COD",
        subtotal: 250,
        total: 250,
        shippingAddress: JSON.stringify({ fullName: "Sara Guest" }),
        billingAddress: "{}",
        createdAt: new Date(Date.now() + 60_000),
      },
    });
    const res = await get("/dashboard/orders?payment=uncollected&paymentMethod=COD", moderator);
    await prisma.order.delete({ where: { id: extra.id } });
    expect(res.status).toBe(200);
    expect(res.body.data.count).toBeGreaterThanOrEqual(before.count + 1);
    expect(res.body.data.orders.length).toBeLessThanOrEqual(8);
    expect(res.body.data.orders.find((o: { id: string }) => o.id === extra.id)).toMatchObject({
      customerName: "Sara Guest",
      paymentStatus: "PENDING",
      total: 250,
    });
  });

  it.each(["status=GONE", "payment=maybe", "paymentMethod=CHEQUE"])("refuses %s", async (bad) => {
    expect((await get(`/dashboard/orders?${bad}`)).status).toBe(422);
    expect((await get(`/reports?type=sales&${bad}`)).status).toBe(422);
  });

  it("customers: spending without cancelled orders, and what guests spent beside it", async () => {
    const { summary, customers } = (await get(`/reports?type=customers&${DAYS}`)).body.data;
    expect(customers.find((c: { id: string }) => c.id === buyer.id)).toMatchObject({
      ordersInPeriod: 2,
      totalOrders: 3,
      totalSpent: 1500,
      averageOrderValue: 750,
    });
    expect(customers[0].id).toBe(buyer.id); // the biggest spender first
    expect(summary).toMatchObject({ totalRevenue: 1500, guestOrders: 1, guestRevenue: 300 });
  });

  it("sales CSV: a file, every row, formulas disarmed, Karachi time", async () => {
    const res = await get(`/reports?type=sales&format=csv&${DAYS}&payment=collected`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe(
      'attachment; filename="sales-1998-03-01_1998-03-31.csv"',
    );
    expect(rows(res.text)).toEqual([
      "Order,Date,Customer,Status,Payment method,Payment status,Items,Total",
      `${run}-c,1998-03-13 01:30,"'=Guest, Person",CONFIRMED,BANK_TRANSFER,PAID,0,300`,
      `${run}-a,1998-03-11 01:30,Test USER,DELIVERED,COD,PAID,0,1000`,
    ]);
  });

  it("customers CSV: with e-mail and phone; only those with orders when asked", async () => {
    const all = rows((await get(`/reports?type=customers&format=csv&${DAYS}`)).text);
    const some = rows(
      (await get(`/reports?type=customers&format=csv&onlyWithOrders=true&${DAYS}`)).text,
    );
    expect(some).toHaveLength(2);
    expect(some[1]).toContain(`${run}-buyer@example.test,'+923001234567,2,3,1500,750,`);
    expect(all.length).toBeGreaterThanOrEqual(some.length);
  });

  it("inventory CSV: filtered by stock, named for today", async () => {
    const product = await prisma.product.create({
      data: {
        name: `${run} pen`,
        slug: `${run}-pen`,
        sku: `${run}-pen`,
        price: 25,
        stockQuantity: 0,
      },
    });
    const out = await get("/reports?type=inventory&format=csv&stockStatus=OUT_OF_STOCK");
    const inStock = await get("/reports?type=inventory&format=csv&stockStatus=IN_STOCK");
    await prisma.product.delete({ where: { id: product.id } });
    expect(out.headers["content-disposition"]).toMatch(/filename="inventory-\d{4}-\d\d-\d\d\.csv"/);
    expect(out.text).toContain(`${run} pen,${run}-pen,Uncategorized,25,0,`);
    expect(inStock.text).not.toContain(`${run} pen`);
  });

  it("an empty period is a header and nothing else", async () => {
    const res = await get("/reports?type=sales&format=csv&startDate=1997-01-01&endDate=1997-01-02");
    expect(rows(res.text)).toHaveLength(1);
  });

  it("moderators: no customer report and no files; sales on screen as before", async () => {
    expect((await get(`/reports?type=customers&${DAYS}`, moderator)).status).toBe(403);
    expect((await get(`/reports?type=sales&format=csv&${DAYS}`, moderator)).status).toBe(403);
    expect((await get(`/reports?type=sales&${DAYS}`, moderator)).status).toBe(200);
    expect((await get(`/reports?type=sales&${DAYS}`, buyer)).status).toBe(403);
  });
});
