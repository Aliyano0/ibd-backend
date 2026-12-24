/** `DELETE /auth/account` validates its body (spec 058, follow-up fix). Google accounts send none at all. */
import { beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import request from "supertest";
import type { Express } from "express";

let passwordHash: string | null = null;
const update = jest.fn(async () => ({}));
const row = () => ({
  id: "user-1",
  email: "buyer@example.test",
  role: "USER",
  tokenVersion: 0,
  isActive: true,
  password: passwordHash,
  orders: [],
});

const db = {
  user: { findUnique: async () => row(), update },
  session: { deleteMany: async () => ({ count: 0 }) },
  $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
};
jest.unstable_mockModule("@config/database.js", () => ({
  default: {
    connect: async () => undefined,
    disconnect: async () => undefined,
    getInstance: () => ({}),
    isConnected: () => false,
  },
  prisma: db,
}));

const { createApp } = await import("../../src/app.ts");
const { generateAccessToken } = await import("../../src/config/jwt.ts");

describe("DELETE /api/v1/auth/account", () => {
  let app: Express;
  const call = () =>
    request(app)
      .delete("/api/v1/auth/account")
      .set(
        "Authorization",
        `Bearer ${generateAccessToken({ id: "user-1", email: "buyer@example.test", role: "USER" })}`,
      );

  beforeAll(() => {
    app = createApp();
  });
  beforeEach(() => {
    passwordHash = null;
    update.mockClear();
  });

  it("deletes a Google account that sends no body", async () => {
    const res = await call().set("Content-Type", "application/json");
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalled();
  });

  it("asks a password account for its password when there is no body", async () => {
    passwordHash = "$2b$12$abcdefghijklmnopqrstuuN9q2Vh3o1t0m8F1r0Qn5m0m0m0m0m0m";
    const res = await call();
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Password is required to delete your account");
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses a password that is not text", async () => {
    passwordHash = "$2b$12$abcdefghijklmnopqrstuuN9q2Vh3o1t0m8F1r0Qn5m0m0m0m0m0m";
    const res = await call().send({ password: 12345 });
    expect(res.status).toBe(422);
    expect(update).not.toHaveBeenCalled();
  });
});
