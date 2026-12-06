/**
 * Spec 061 §9 D2: `GET /admin/users?isActive=true|false` answered 400, because `validate()` leaves the query as text
 * and Prisma got the text instead of a boolean. Local test database only.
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

jest.setTimeout(60_000);

const SUITE = "admin-users-query.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const run = `061u-${crypto.randomBytes(5).toString("hex")}`;
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use("/admin", adminRoutes);
  app.use(errorHandler);

  let admin: TestUser;
  let active: TestUser;
  let inactive: TestUser;

  beforeAll(async () => {
    admin = await createTestUser(USER_ROLES.ADMIN, `${run}-admin@example.test`);
    active = await createTestUser(USER_ROLES.USER, `${run}-active@example.test`);
    inactive = await createTestUser(USER_ROLES.USER, `${run}-inactive@example.test`);
    await prisma.user.update({ where: { id: inactive.id }, data: { isActive: false } });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: run } } });
    await DatabaseClient.disconnect();
  });

  const users = (query: string) =>
    request(app).get(`/admin/users?search=${run}&${query}`).set("Authorization", admin.bearer);

  const ids = (res: { body: { data: { users: Array<{ id: string }> } } }) =>
    res.body.data.users.map((u) => u.id);

  it("isActive=true lists only active accounts", async () => {
    const res = await users("isActive=true");
    expect(res.status).toBe(200);
    expect(ids(res)).toContain(active.id);
    expect(ids(res)).not.toContain(inactive.id);
  });

  it("isActive=false lists only inactive accounts (the text 'false' is not true)", async () => {
    const res = await users("isActive=false");
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([inactive.id]);
  });

  it("without the filter lists both", async () => {
    const res = await users("");
    expect(res.status).toBe(200);
    expect(ids(res).sort()).toEqual([active.id, inactive.id, admin.id].sort());
  });

  it.each(["yes", "1", ""])("refuses isActive=%j", async (value) => {
    const res = await users(`isActive=${value}`);
    expect(res.status).toBe(422);
  });
});
