/**
 * Spec 071 §3: the refresh token is replaced on use, no customer is signed out by a lost answer or parallel calls, and a
 * replaced token that comes back ends the login.
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from "@jest/globals";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import { login, logout } from "@services/auth.service.js";
import { PARALLEL_CALLS_MS, refreshAccessToken } from "@services/session-refresh.service.js";
import { authenticate } from "@middleware/auth.middleware.js";
import { clearAuthUserCache } from "@utils/auth-user-cache.js";
import { ERROR_CODES } from "@utils/constants.js";
import { hashToken } from "@utils/token-hash.js";

jest.setTimeout(60_000);
const SUITE = "refresh-rotation.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const email = `071-${crypto.randomBytes(5).toString("hex")}@example.test`;
  const password = "StrongPass1!";
  let userId: string;
  let first: { accessToken: string; refreshToken: string };

  const sessions = () => prisma.session.findMany({ where: { userId } });
  const rotate = async (token: string): Promise<string> => {
    const { refreshToken } = await refreshAccessToken(token, { rotate: true });
    if (!refreshToken) throw new Error("no new refresh token");
    return refreshToken;
  };
  /** Moves this login's rotation times back, as if that much time had passed. */
  const pass = async (ms: number) => {
    const [row] = await sessions();
    const back = (at: Date | null) => at && new Date(at.getTime() - ms);
    await prisma.session.update({
      where: { id: row.id },
      data: { confirmedAt: back(row.confirmedAt), nextIssuedAt: back(row.nextIssuedAt) },
    });
  };
  const accessError = async (token: string) => {
    const next = jest.fn();
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;
    await authenticate(req, {} as Response, next as unknown as NextFunction);
    return (next.mock.calls[0]?.[0] as { code?: string } | undefined)?.code;
  };
  const expectEnded = async (token: string) => {
    await expect(refreshAccessToken(token, { rotate: true })).rejects.toMatchObject({
      code: ERROR_CODES.TOKEN_REVOKED,
    });
    expect(await sessions()).toHaveLength(0);
  };

  beforeAll(async () => {
    await DatabaseClient.connect();
    const user = await prisma.user.create({
      data: {
        email,
        fullName: "Rotation Tester",
        password: await bcrypt.hash(password, 4),
        emailVerified: true,
      },
    });
    userId = user.id;
  });
  beforeEach(async () => {
    await prisma.session.deleteMany({ where: { userId } });
    clearAuthUserCache();
    first = await login({ email, password });
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await DatabaseClient.disconnect();
  });

  it.each([
    [undefined, 7],
    [false, 7],
    [true, 30],
  ])(
    "remember me %s: the login and its token last %i days, also after a new token",
    async (rememberMe, days) => {
      await prisma.session.deleteMany({ where: { userId } });
      const { refreshToken } = await login({ email, password, rememberMe });
      const ends = Date.now() + days * 86_400_000;
      for (const token of [refreshToken, await rotate(refreshToken)]) {
        const { exp } = jwt.decode(token) as { exp: number };
        expect(Math.abs(exp * 1000 - ends)).toBeLessThan(10_000);
      }
      const [row] = await sessions();
      expect(Math.abs(row.expiresAt.getTime() - ends)).toBeLessThan(10_000);
    },
  );

  it("renews when the database takes longer than Prisma's 2 seconds to give a connection", async () => {
    // Every connection of the pool is busy, as when Neon wakes up
    const holders = Array.from(
      { length: Number(process.env.DATABASE_POOL_MAX) },
      () => prisma.$queryRaw`SELECT 1 FROM pg_sleep(3)`,
    );
    const { accessToken } = await refreshAccessToken(first.refreshToken, { rotate: true });
    expect(accessToken).toBeTruthy();
    await Promise.all(holders);
  });

  it("gives a new token each time, for the same login, without making it last longer", async () => {
    const [before] = await sessions();
    const second = await rotate(first.refreshToken);
    const third = await rotate(second);
    expect(new Set([first.refreshToken, second, third]).size).toBe(3);

    const [after] = await sessions();
    expect(after.id).toBe(before.id);
    expect(after.expiresAt).toEqual(before.expiresAt);
    expect(after.refreshTokenHash).toBe(hashToken(second)); // the third has not been seen yet
    expect(JSON.stringify(after)).not.toContain(third);
    const claims = jwt.decode(third) as Record<string, unknown>;
    expect(Object.keys(claims).sort()).toEqual(["exp", "iat", "jti", "sid", "userId"]);
    expect(claims.exp).toBe(Math.floor(before.expiresAt.getTime() / 1000));
  });

  it("gives no new token to a caller that cannot save one", async () => {
    expect(await refreshAccessToken(first.refreshToken)).toEqual({
      accessToken: expect.any(String),
    });
    expect((await sessions())[0].nextTokenId).toBeNull();
  });

  it("parallel calls get the same new token", async () => {
    const answers = await Promise.all(Array.from({ length: 8 }, () => rotate(first.refreshToken)));
    expect(new Set(answers).size).toBe(1);
    await rotate(answers[0]);
  });

  it("a lost answer signs nobody out, however long it takes", async () => {
    await rotate(first.refreshToken); // never reaches the browser
    await pass(3 * 24 * 60 * 60 * 1000);
    const second = await rotate(first.refreshToken);
    await rotate(second);
    expect(await sessions()).toHaveLength(1);
  });

  it("a call with the old token that was still on its way is answered, without a new token", async () => {
    const second = await rotate(first.refreshToken);
    await rotate(second); // proves that the browser has the second
    expect(await refreshAccessToken(first.refreshToken, { rotate: true })).toEqual({
      accessToken: expect.any(String),
    });
    expect(await sessions()).toHaveLength(1);
  });

  it("an old token that comes back after the new one was used ends the login", async () => {
    const second = await rotate(first.refreshToken);
    const { accessToken } = await refreshAccessToken(second); // a page or server action counts as use
    await pass(PARALLEL_CALLS_MS + 1000);
    expect(await accessError(accessToken)).toBeUndefined();
    await expectEnded(first.refreshToken);
    // Both holders are out, access tokens included
    expect(await accessError(accessToken)).toBe(ERROR_CODES.TOKEN_REVOKED);
    await expect(refreshAccessToken(second)).rejects.toThrow("Invalid refresh token");
  });

  it("a thief who refreshes in step with the customer is found out", async () => {
    const customer = await rotate(first.refreshToken);
    await pass(PARALLEL_CALLS_MS + 1000);
    const thief = await rotate(first.refreshToken); // looks like a lost answer, so it is given
    expect(thief).not.toBe(customer);
    await expectEnded(customer);
  });

  it("ends only that login, not the person's other devices", async () => {
    const other = await login({ email, password });
    const second = await rotate(first.refreshToken);
    await rotate(second);
    const row = await prisma.session.findFirstOrThrow({
      where: { refreshTokenHash: hashToken(second) },
    });
    await prisma.session.update({
      where: { id: row.id },
      data: { confirmedAt: new Date(Date.now() - PARALLEL_CALLS_MS - 1000) },
    });
    await expect(refreshAccessToken(first.refreshToken)).rejects.toThrow();
    expect((await refreshAccessToken(other.refreshToken)).accessToken).toBeTruthy();
  });

  it("logging out works with a new token that was never used", async () => {
    await logout(await rotate(first.refreshToken));
    expect(await sessions()).toHaveLength(0);
  });

  it("a made-up token for a real login does not end it", async () => {
    const [row] = await sessions();
    const forged = jwt.sign({ userId, sid: row.id, jti: "x" }, "guess", { expiresIn: "1d" });
    await expect(refreshAccessToken(forged, { rotate: true })).rejects.toThrow(
      "Invalid refresh token",
    );
    expect(await sessions()).toHaveLength(1);
  });

  it("a login from before the release is taken along", async () => {
    // Its token does not name the login
    const old = jwt.sign({ userId, email, role: "USER", tv: 0 }, "an older token, found by hash");
    const [row] = await sessions();
    await prisma.session.update({
      where: { id: row.id },
      data: { refreshTokenHash: hashToken(old) },
    });
    const second = await rotate(old);
    await rotate(second);
    expect((await sessions())[0].refreshTokenHash).toBe(hashToken(second));
  });
});
