/**
 * Spec 065 — the one-time code that carries a Google sign-in to the storefront's server.
 * Runs on the local throwaway `ibd_test` database only (spec 051 §7).
 */
import { jest, it, expect, afterAll } from "@jest/globals";
import crypto from "crypto";
import express from "express";
import request from "supertest";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import { createTestUser } from "../helpers/auth.js";
import { USER_ROLES } from "@utils/constants.js";
import { hashToken } from "@utils/token-hash.js";
import { verifyAccessToken } from "@config/jwt.js";
import { createOAuthHandoff, exchangeOAuthHandoff } from "@services/oauth-handoff.service.js";
import { exchangeOAuthCode } from "@controllers/google-auth.controller.js";
import { errorHandler } from "@middleware/error.middleware.js";
import { validateBody } from "@middleware/validate.middleware.js";
import { oauthExchangeSchema } from "@validators/auth.validator.js";

jest.setTimeout(60_000);

const SUITE = "oauth-handoff.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const prefix = `065-${crypto.randomBytes(5).toString("hex")}`;
  const makeUser = async (name: string) => {
    const user = await createTestUser(USER_ROLES.USER, `${prefix}-${name}@example.test`);
    await prisma.user.update({ where: { id: user.id }, data: { isActive: true, password: null } });
    return user;
  };
  const refused = async (code: string) =>
    expect(exchangeOAuthHandoff(code)).rejects.toMatchObject({
      statusCode: 401,
      message: "Invalid or expired code",
    });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
    await DatabaseClient.disconnect();
  });

  it("a code gives the session once: tokens, user without password, return path", async () => {
    const user = await makeUser("once");
    const code = await createOAuthHandoff(user.id, "/user/orders");
    const result = await exchangeOAuthHandoff(code);

    expect(verifyAccessToken(result.accessToken)).toMatchObject({ id: user.id });
    expect(result.returnTo).toBe("/user/orders");
    expect(result.user.id).toBe(user.id);
    expect(result.user).not.toHaveProperty("password");

    // the session row holds only the hash of the refresh token (spec 053 §3)
    const session = await prisma.session.findUnique({
      where: { refreshTokenHash: hashToken(result.refreshToken) },
    });
    expect(session?.userId).toBe(user.id);
    expect(session?.refreshToken).toBeNull();

    await refused(code);
  });

  it("stores only the hash of the code and lives for 60 seconds", async () => {
    const user = await makeUser("hash");
    const before = Date.now();
    const code = await createOAuthHandoff(user.id, "/");
    const rows = await prisma.oauthHandoff.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.codeHash).toBe(hashToken(code));
    expect(JSON.stringify(rows[0])).not.toContain(code);
    const life = rows[0]!.expiresAt.getTime() - before;
    expect(life).toBeGreaterThan(55_000);
    expect(life).toBeLessThanOrEqual(61_000);
    expect(code).toHaveLength(43);
  });

  it("two requests at the same moment: exactly one wins", async () => {
    const user = await makeUser("race");
    const code = await createOAuthHandoff(user.id, "/");
    const results = await Promise.allSettled([
      exchangeOAuthHandoff(code),
      exchangeOAuthHandoff(code),
      exchangeOAuthHandoff(code),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(2);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it("an expired code, an unknown code and a made-up one get the same refusal", async () => {
    const user = await makeUser("expired");
    const code = await createOAuthHandoff(user.id, "/");
    await prisma.oauthHandoff.update({
      where: { codeHash: hashToken(code) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await refused(code);
    await refused(crypto.randomBytes(32).toString("base64url"));
    await refused("x".repeat(43));
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("an account switched off during the minute is refused, and starts no session", async () => {
    const user = await makeUser("off");
    const code = await createOAuthHandoff(user.id, "/");
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    await refused(code);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("writing a new code removes rows that have expired", async () => {
    const user = await makeUser("sweep");
    const old = await createOAuthHandoff(user.id, "/");
    await prisma.oauthHandoff.update({
      where: { codeHash: hashToken(old) },
      data: { expiresAt: new Date(Date.now() - 5000) },
    });
    await createOAuthHandoff(user.id, "/");
    const rows = await prisma.oauthHandoff.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.codeHash).not.toBe(hashToken(old));
  });

  it("deleting the user removes their codes", async () => {
    const user = await makeUser("cascade");
    await createOAuthHandoff(user.id, "/");
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.oauthHandoff.count({ where: { userId: user.id } })).toBe(0);
  });

  describe("POST /auth/oauth/exchange", () => {
    const app = express();
    app.use(express.json());
    app.post("/x", validateBody(oauthExchangeSchema), exchangeOAuthCode);
    app.use(errorHandler);

    it("answers the tokens, never cached", async () => {
      const user = await makeUser("http");
      const code = await createOAuthHandoff(user.id, "/cart");
      const res = await request(app).post("/x").send({ code }).expect(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.body.data.returnTo).toBe("/cart");
      expect(typeof res.body.data.accessToken).toBe("string");
      expect(typeof res.body.data.refreshToken).toBe("string");
      expect(res.body.data.user).not.toHaveProperty("password");
      await request(app).post("/x").send({ code }).expect(401);
    });

    it("refuses a missing, short or oversized code before touching the database", async () => {
      await request(app).post("/x").send({}).expect(422);
      await request(app).post("/x").send({ code: "short" }).expect(422);
      await request(app)
        .post("/x")
        .send({ code: "a".repeat(101) })
        .expect(422);
      await request(app)
        .post("/x")
        .send({ code: { $ne: null } })
        .expect(422);
    });
  });
});
