/**
 * Spec 061 §8: the sales and customer reports take dates. `validate()` leaves the query as text, so a plain day such
 * as `2025-01-01` used to reach Prisma unconverted and answer 400. A plain day now means that whole Karachi day.
 * Local test database only. The dates are in 1999, where no other suite makes orders.
 */
import express from "express";
import request from "supertest";
import crypto from "crypto";
import { jest, it, expect, beforeAll, afterAll } from "@jest/globals";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import { USER_ROLES } from "@utils/constants.js";
import { errorHandler } from "@middleware/error.middleware.js";
import { requestIdMiddleware } from "@middleware/logging.middleware.js";
import adminRoutes from "@routes/admin.routes.js";
import orderRoutes from "@routes/order.routes.js";

jest.setTimeout(60_000);

const SUITE = "admin-reports.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const run = `061r-${crypto.randomBytes(5).toString("hex")}`;
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use("/admin", adminRoutes);
  app.use(orderRoutes);
  app.use(errorHandler);

  let admin: TestUser;
  let buyer: TestUser;

  // Karachi is UTC+5: its 1 June 1999 runs from 31 May 19:00 UTC to 1 June 18:59 UTC.
  const ORDERS = {
    dayBefore: "1999-05-31T18:30:00Z",
    firstHour: "1999-05-31T19:30:00Z",
    lastHour: "1999-06-02T18:30:00Z",
    dayAfter: "1999-06-02T19:30:00Z",
  } as const;
  const numberOf = (name: keyof typeof ORDERS) => `${run}-${name}`;

  beforeAll(async () => {
    admin = await createTestUser(USER_ROLES.ADMIN, `${run}-admin@example.test`);
    buyer = await createTestUser(USER_ROLES.USER, `${run}-buyer@example.test`);
    const address = JSON.stringify({ fullName: "Report Buyer" });
    for (const [name, createdAt] of Object.entries(ORDERS)) {
      await prisma.order.create({
        data: {
          orderNumber: `${run}-${name}`,
          displayNumber: `${run}-${name}`.slice(-24),
          userId: buyer.id,
          paymentMethod: "COD",
          // A sale: an order still PENDING is not revenue (spec 064)
          status: "CONFIRMED",
          subtotal: 100,
          total: 100,
          shippingAddress: address,
          billingAddress: address,
          createdAt: new Date(createdAt),
        },
      });
    }
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { orderNumber: { startsWith: run } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: run } } });
    await DatabaseClient.disconnect();
  });

  const report = (query: string) =>
    request(app).get(`/admin/reports?${query}`).set("Authorization", admin.bearer);

  const numbers = (orders: Array<{ orderNumber: string }>) =>
    orders
      .map((o) => o.orderNumber)
      .filter((n) => n.startsWith(run))
      .sort();

  it("sales: plain days cover whole Karachi days, both ends included", async () => {
    const res = await report("type=sales&period=custom&startDate=1999-06-01&endDate=1999-06-02");
    expect(res.status).toBe(200);
    expect(numbers(res.body.data.orders)).toEqual([numberOf("firstHour"), numberOf("lastHour")]);
    expect(res.body.data.dateRange).toEqual({
      from: "1999-05-31T19:00:00.000Z",
      to: "1999-06-02T18:59:59.999Z",
    });
  });

  it("sales: the same day as start and end is that one day", async () => {
    const res = await report("type=sales&startDate=1999-06-01&endDate=1999-06-01");
    expect(numbers(res.body.data.orders)).toEqual([numberOf("firstHour")]);
  });

  it("sales: a full date and time is taken as written", async () => {
    const res = await report(
      "type=sales&startDate=1999-05-31T18:00:00Z&endDate=1999-05-31T19:00:00Z",
    );
    expect(numbers(res.body.data.orders)).toEqual([numberOf("dayBefore")]);
  });

  it("customers: counts the orders of the days asked for", async () => {
    const res = await report("type=customers&startDate=1999-06-01&endDate=1999-06-02");
    expect(res.status).toBe(200);
    const row = res.body.data.customers.find((c: { id: string }) => c.id === buyer.id);
    expect(row).toMatchObject({ ordersInPeriod: 2, totalSpent: 200, totalOrders: 4 });
  });

  it.each(["sales", "customers"])("%s: without dates it reports this month", async (type) => {
    const res = await report(`type=${type}`);
    expect(res.status).toBe(200);
    expect(res.body.data.period).toBe("monthly");
  });

  it.each(["1999-02-30", "1999-13-01", "yesterday", ""])("refuses the date %j", async (date) => {
    const res = await report(`type=sales&startDate=${date}`);
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual([{ field: "startDate", message: "Invalid date" }]);
  });

  // Spec 061 §9 D1: the dashboard stats had the same fault as the reports (a plain day answered 400).
  describe("dashboard stats", () => {
    const stats = (query: string) =>
      request(app).get(`/admin/dashboard/stats?${query}`).set("Authorization", admin.bearer);

    it("counts the orders of the Karachi days asked for", async () => {
      const res = await stats("startDate=1999-06-01&endDate=1999-06-02");
      expect(res.status).toBe(200);
      expect(res.body.data.orders.total).toBe(2);
      expect(res.body.data.dateRange).toEqual({
        from: "1999-05-31T19:00:00.000Z",
        to: "1999-06-02T18:59:59.999Z",
      });
    });

    it("takes a date with a time as written", async () => {
      const res = await stats("startDate=1999-05-31T18:00:00Z&endDate=1999-05-31T19:00:00Z");
      expect(res.status).toBe(200);
      expect(res.body.data.orders.total).toBe(1);
    });

    it("still answers by period when no date is given", async () => {
      const res = await stats("period=daily");
      expect(res.status).toBe(200);
      expect(res.body.data.period).toBe("daily");
    });

    it.each(["1999-02-30", "yesterday"])("refuses the date %j", async (date) => {
      const res = await stats(`startDate=${date}`);
      expect(res.status).toBe(422);
      expect(res.body.error.details).toEqual([{ field: "startDate", message: "Invalid date" }]);
    });
  });

  // Spec 061 §9 D5: the admin order list stopped at 00:00 UTC of the end day, so that day was left out.
  describe("admin order list", () => {
    const list = (query: string) =>
      request(app).get(`/admin/orders?limit=100&${query}`).set("Authorization", admin.bearer);

    it("includes the whole end day in Karachi time", async () => {
      const res = await list("startDate=1999-06-01&endDate=1999-06-02");
      expect(res.status).toBe(200);
      expect(numbers(res.body.data.orders)).toEqual([numberOf("firstHour"), numberOf("lastHour")]);
    });

    it("takes a date with a time as written", async () => {
      const res = await list("startDate=1999-05-31T18:00:00Z&endDate=1999-05-31T19:00:00Z");
      expect(numbers(res.body.data.orders)).toEqual([numberOf("dayBefore")]);
    });

    it("refuses an impossible day", async () => {
      const res = await list("endDate=1999-02-30");
      expect(res.status).toBe(422);
    });
  });
});
