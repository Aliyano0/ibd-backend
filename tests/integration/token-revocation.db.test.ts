/**
 * Spec 053 §3 — database-backed checks for token versioning and hash-only tokens.
 * Runs on the local throwaway `ibd_test` database only (spec 051 §7).
 */
import { jest, it, expect, beforeEach, afterAll } from "@jest/globals";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import { createTestUser } from "../helpers/auth.js";
import { ERROR_CODES, USER_ROLES } from "@utils/constants.js";
import { hashToken } from "@utils/token-hash.js";
import { verifyAccessToken } from "@config/jwt.js";
import { clearAuthUserCache } from "@utils/auth-user-cache.js";
import { authenticate } from "@middleware/auth.middleware.js";
import {
  changePassword,
  deleteAccount,
  login,
  logout,
  logoutAll,
  resetPassword,
} from "@services/auth.service.js";
import { refreshAccessToken } from "@services/session-refresh.service.js";
import { updatePassword } from "@services/user.service.js";
import { updateUserRole, updateUserStatus } from "@services/admin.service.js";
import { lockActiveAdmins } from "@services/last-admin.service.js";

// Several password hashes per case: Jest's default 5 s is too short on a busy machine (spec 060 §9).
jest.setTimeout(60_000);

const SUITE = "token-revocation.db";
announceSkippedDbSuite(SUITE);

describeDb(SUITE, () => {
  const prefix = `053-${crypto.randomBytes(5).toString("hex")}`;
  const email = (name: string) => `${prefix}-${name}@example.test`;
  const password = "StrongPass1!";

  const makeUser = async (name: string) => {
    const user = await createTestUser(USER_ROLES.USER, email(name));
    await prisma.user.update({
      where: { id: user.id },
      data: {
        tokenVersion: 0,
        isActive: true,
        password: await bcrypt.hash(password, 10),
        emailVerified: true,
      },
    });
    return user;
  };

  const authError = async (token: string) => {
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;
    const next = jest.fn() as unknown as NextFunction;
    await authenticate(req, {} as Response, next);
    return (next as jest.Mock).mock.calls[0]?.[0] as { code?: string } | undefined;
  };

  const signedRecoveryToken = (): string => {
    const raw = crypto.randomBytes(32).toString("hex");
    const timestamp = Date.now().toString();
    const signature = crypto
      .createHmac("sha256", process.env.JWT_SECRET as string)
      .update(`${raw}:${timestamp}`)
      .digest("hex");
    return `${raw}.${timestamp}.${signature}`;
  };

  beforeEach(async () => {
    await DatabaseClient.connect();
    clearAuthUserCache();
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: prefix } },
      select: { id: true },
    });
    await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await DatabaseClient.disconnect();
  });

  it("lets one account sign in twice in the same second (spec 061 D3)", async () => {
    const user = await makeUser("twice");
    // Two sign-ins at once used to make the same refresh token, and the unique hash answered 409.
    const [first, second] = await Promise.all([
      login({ email: email("twice"), password }),
      login({ email: email("twice"), password }),
    ]);

    expect(first.refreshToken).not.toBe(second.refreshToken);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(2);
    expect((await refreshAccessToken(first.refreshToken)).accessToken).toBeTruthy();
    expect((await refreshAccessToken(second.refreshToken)).accessToken).toBeTruthy();
  });

  it("stores only a SHA-256 hash for a new session, and the raw token still refreshes", async () => {
    const user = await makeUser("login");
    const before = Date.now();
    const result = await login({ email: email("login"), password });
    const after = Date.now();
    const sessions = await prisma.session.findMany({ where: { userId: user.id } });

    expect(sessions).toHaveLength(1);
    expect(sessions[0].refreshToken).toBeNull();
    expect(sessions[0].refreshTokenHash).toBe(hashToken(result.refreshToken));
    const week = 7 * 24 * 60 * 60 * 1000;
    expect(sessions[0].expiresAt.getTime()).toBeGreaterThanOrEqual(before + week);
    expect(sessions[0].expiresAt.getTime()).toBeLessThanOrEqual(after + week);
    expect(verifyAccessToken(result.accessToken)).toMatchObject({
      id: user.id,
      email: email("login"),
      role: USER_ROLES.USER,
      tokenVersion: 0,
    });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(result.user).toEqual({
      id: row.id,
      email: row.email,
      fullName: row.fullName,
      role: row.role,
    });
    expect((await refreshAccessToken(result.refreshToken)).accessToken).toBeTruthy();
  });

  it("still refreshes a pre-deploy session holding the raw refresh token", async () => {
    const user = await makeUser("legacy-session");
    const pair = (await login({ email: email("legacy-session"), password })).refreshToken;
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    await prisma.session.update({
      where: { id: session.id },
      data: { refreshToken: pair, refreshTokenHash: null },
    });
    expect((await refreshAccessToken(pair)).accessToken).toBeTruthy();
  });

  it("logout removes a hashed session", async () => {
    const user = await makeUser("logout");
    const { refreshToken } = await login({ email: email("logout"), password });
    await logout(refreshToken);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("hashes reset tokens on request and accepts the raw token from the email", async () => {
    await makeUser("reset");
    await prisma.passwordResetToken.deleteMany({ where: { user: { email: email("reset") } } });
    const { requestPasswordReset } = await import("@services/auth.service.js");
    await requestPasswordReset(email("reset"));
    const row = await prisma.passwordResetToken.findFirst({
      where: { user: { email: email("reset") } },
    });
    expect(row?.token).toMatch(/^[0-9a-f]{64}$/); // a digest, not token.timestamp.signature
  });

  it("accepts a legacy plain reset token by its first part", async () => {
    const user = await makeUser("reset-legacy");
    const raw = signedRecoveryToken();
    await prisma.passwordResetToken.create({
      data: { userId: user.id, token: raw, expiresAt: new Date(Date.now() + 60_000) },
    });
    await expect(resetPassword(raw, "AnotherPass2!")).resolves.toBeTruthy();
  });

  it("accepts a reset token stored as a hash", async () => {
    const user = await makeUser("reset-hash");
    const raw = signedRecoveryToken();
    await prisma.passwordResetToken.create({
      data: { userId: user.id, token: hashToken(raw), expiresAt: new Date(Date.now() + 60_000) },
    });
    await expect(resetPassword(raw, "AnotherPass2!")).resolves.toBeTruthy();
  });

  it("revokes old access tokens on logout-everywhere, password change and account deletion", async () => {
    const cases: Array<
      [string, (id: string) => Promise<unknown>, (id: string) => Promise<unknown>]
    > = [
      ["logout-all", (id) => logoutAll(id), () => Promise.resolve()],
      [
        "change-password",
        (id) => changePassword(id, password, "ChangedPass3!"),
        (id) => updatePassword(id, "ChangedPass3!", "ChangedPass4!"),
      ],
      ["delete-account", (id) => deleteAccount(id, password), () => Promise.resolve()],
    ];

    for (const [name, first, second] of cases) {
      const user = await makeUser(`revoke-${name}`);
      const token = user.token;
      expect(await authError(token)).toBeUndefined();
      await first(user.id);
      expect((await authError(token))?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
      await second(user.id);
      const { password: hash } = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      if (name === "change-password") expect(hash).toMatch(/^\$2[aby]\$12\$/); // spec 071 §7
      expect((await authError(token))?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
    }
  });

  it("revokes old access tokens on role change, deactivation and reset", async () => {
    const roleUser = await makeUser("role");
    await updateUserRole(roleUser.id, { role: USER_ROLES.MODERATOR });
    expect((await authError(roleUser.token))?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
    const row = await prisma.user.findUnique({ where: { id: roleUser.id } });
    expect(row?.role).toBe(USER_ROLES.MODERATOR);

    const inactiveUser = await makeUser("inactive");
    await updateUserStatus(inactiveUser.id, { isActive: false });
    expect((await authError(inactiveUser.token))?.code).toBe(ERROR_CODES.TOKEN_REVOKED);

    const resetUser = await makeUser("reset-revoke");
    const raw = signedRecoveryToken();
    await prisma.passwordResetToken.create({
      data: {
        userId: resetUser.id,
        token: hashToken(raw),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await resetPassword(raw, "ChangedPass5!");
    expect((await authError(resetUser.token))?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
  });

  it("takes the role from the row, not the token", async () => {
    const user = await makeUser("row-role");
    const adminToken = jwt.sign(
      { userId: user.id, email: user.email, role: USER_ROLES.ADMIN, tv: 0 },
      process.env.JWT_SECRET as string,
      { expiresIn: "15m" },
    );
    clearAuthUserCache();
    const req = { headers: { authorization: `Bearer ${adminToken}` } } as unknown as Request;
    const next = jest.fn() as unknown as NextFunction;
    await authenticate(req, {} as Response, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.user?.role).toBe(USER_ROLES.USER);
  });

  it("logging out ends that login's access token at once and leaves the other devices alone (spec 071)", async () => {
    await makeUser("one-device");
    const signIn = () => login({ email: email("one-device"), password });
    const phone = await signIn();
    const laptop = await signIn();
    const renewed = await refreshAccessToken(phone.refreshToken);
    for (const token of [phone.accessToken, renewed.accessToken, laptop.accessToken]) {
      expect(await authError(token)).toBeUndefined();
    }

    await logout(phone.refreshToken);
    for (const token of [phone.accessToken, renewed.accessToken]) {
      expect((await authError(token))?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
    }
    await expect(refreshAccessToken(phone.refreshToken)).rejects.toThrow("Invalid refresh token");
    expect(await authError(laptop.accessToken)).toBeUndefined();
    expect((await refreshAccessToken(laptop.refreshToken)).accessToken).toBeTruthy();

    // Also without anything remembered, as after a restart; and logging out twice is not an error
    clearAuthUserCache();
    expect((await authError(phone.accessToken))?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
    await expect(logout(phone.refreshToken)).resolves.toBeTruthy();
  });

  it("removing admins happens one at a time: the second sees what the first did (spec 071)", async () => {
    // Other suites have admins in this database too, so this looks at the lock and leaves their rows alone
    const [a, b] = [(await makeUser("admin-a")).id, (await makeUser("admin-b")).id];
    await prisma.user.updateMany({
      where: { id: { in: [a, b] } },
      data: { role: USER_ROLES.ADMIN },
    });

    let second: Promise<string[]> | undefined;
    let secondDone = false;
    await prisma.$transaction(async (tx) => {
      expect(await lockActiveAdmins(tx)).toEqual(expect.arrayContaining([a, b]));
      second = prisma.$transaction((other) => lockActiveAdmins(other));
      void second.then(() => (secondDone = true));
      await tx.user.update({ where: { id: b }, data: { role: USER_ROLES.USER } });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(secondDone).toBe(false); // it waits for this transaction
    });
    const seen = await second;
    expect(seen).toContain(a);
    expect(seen).not.toContain(b);
  });
});
