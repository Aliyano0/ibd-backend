import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";
import { generateAccessToken } from "@config/jwt.js";
import { ERROR_CODES, USER_ROLES } from "@utils/constants.js";

/**
 * Spec 053 §3. A valid JWT is not enough: the user row must still exist, be
 * active, and have the same token version. Revocation must also apply on
 * optional-auth routes so a signed-in request is never silently treated as a
 * guest request.
 */

interface Row {
  id: string;
  email: string;
  role: string;
  tokenVersion: number;
  isActive: boolean;
}

let row: Row;
const findUnique = jest.fn(async () => row);
const userUpdate = jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
  const version = data.tokenVersion as { increment: number } | undefined;
  if (version) row.tokenVersion += version.increment;
  return row;
});
const sessionDeleteMany = jest.fn(async () => ({ count: 1 }));
const sessionFindUnique = jest.fn(async (): Promise<{ id: string } | null> => ({ id: "s-1" }));

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    user: { findUnique, update: userUpdate },
    session: { deleteMany: sessionDeleteMany, findUnique: sessionFindUnique },
  },
}));

const { authenticate, optionalAuthenticate } = await import("@middleware/auth.middleware.js");
const { clearAuthUserCache, setCachedSessionLive } = await import("@utils/auth-user-cache.js");
const { revokeUserTokens } = await import("@services/token-revocation.service.js");

const tokenFor = (version?: number, role = USER_ROLES.USER, id = "user-1"): string =>
  generateAccessToken({ id, email: "buyer@example.com", role, tokenVersion: version });

const oldToken = (): string =>
  jwt.sign(
    { userId: "user-1", email: "buyer@example.com", role: USER_ROLES.USER },
    process.env.JWT_SECRET as string,
    { expiresIn: "15m" },
  );

const run = async (middleware: typeof authenticate, token?: string) => {
  const req = {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  } as unknown as Request;
  const next = jest.fn() as unknown as NextFunction;
  await middleware(req, {} as Response, next);
  return { req, next };
};

const revokedError = (next: NextFunction) => {
  const error = (next as jest.Mock).mock.calls[0]?.[0] as { code?: string } | undefined;
  return error;
};

describe("spec 053 §3 — access tokens follow the user row", () => {
  beforeEach(() => {
    row = {
      id: "user-1",
      email: "buyer@example.com",
      role: USER_ROLES.USER,
      tokenVersion: 0,
      isActive: true,
    };
    findUnique.mockClear();
    userUpdate.mockClear();
    sessionDeleteMany.mockClear();
    clearAuthUserCache();
  });

  it("passes a current token and takes the role and version from the row", async () => {
    const { req, next } = await run(authenticate, tokenFor(0, USER_ROLES.USER));
    expect(next).toHaveBeenCalledWith();
    expect(req.user?.role).toBe(USER_ROLES.USER);
    expect(req.user?.tokenVersion).toBe(0);
  });

  it("overrides a stale role in the token with the row's role", async () => {
    row.role = USER_ROLES.USER;
    const { req, next } = await run(authenticate, tokenFor(0, USER_ROLES.ADMIN));
    expect(next).toHaveBeenCalledWith();
    expect(req.user?.role).toBe(USER_ROLES.USER);
  });

  it("refuses a token whose version is behind the row with TOKEN_REVOKED", async () => {
    row.tokenVersion = 2;
    const { next } = await run(authenticate, tokenFor(1));
    expect(revokedError(next)?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
  });

  it("refuses a token whose version is ahead of the row", async () => {
    const { next } = await run(authenticate, tokenFor(4));
    expect(revokedError(next)?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
  });

  it("counts a pre-deploy token without tv as version 0", async () => {
    const { next } = await run(authenticate, oldToken());
    expect(next).toHaveBeenCalledWith();
  });

  it("refuses an inactive user", async () => {
    row.isActive = false;
    const { next } = await run(authenticate, tokenFor(0));
    expect(revokedError(next)?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
  });

  it("refuses a token for a deleted user", async () => {
    findUnique.mockResolvedValueOnce(undefined as never);
    const { next } = await run(authenticate, tokenFor(0));
    expect(revokedError(next)?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
  });

  it("caches the row for 60 seconds and re-reads it after a drop", async () => {
    await run(authenticate, tokenFor(0));
    await run(authenticate, tokenFor(0));
    expect(findUnique).toHaveBeenCalledTimes(1);
    clearAuthUserCache();
    await run(authenticate, tokenFor(0));
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});

describe("spec 071 — access tokens follow their login", () => {
  const token = () =>
    generateAccessToken({
      id: "user-1",
      email: "buyer@example.com",
      role: USER_ROLES.USER,
      tokenVersion: 0,
      sessionId: "s-1",
    });

  beforeEach(() => {
    row = {
      id: "user-1",
      email: "buyer@example.com",
      role: USER_ROLES.USER,
      tokenVersion: 0,
      isActive: true,
    };
    sessionFindUnique.mockReset().mockResolvedValue({ id: "s-1" });
    clearAuthUserCache();
  });

  it("asks for the login once a minute, not on every request", async () => {
    expect((await run(authenticate, token())).next).toHaveBeenCalledWith();
    expect((await run(authenticate, token())).next).toHaveBeenCalledWith();
    expect(sessionFindUnique).toHaveBeenCalledTimes(1);
  });

  it("refuses a token whose login is gone, on optional routes too", async () => {
    sessionFindUnique.mockResolvedValue(null);
    for (const middleware of [authenticate, optionalAuthenticate]) {
      const { next } = await run(middleware, token());
      expect(revokedError(next)?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
    }
  });

  it("a logout during the check wins: the login is not put back", async () => {
    sessionFindUnique.mockImplementation(async () => {
      setCachedSessionLive("s-1", false); // the logout finishes after this read saw the row
      return { id: "s-1" };
    });
    expect(revokedError((await run(authenticate, token())).next)?.code).toBe(
      ERROR_CODES.TOKEN_REVOKED,
    );
  });

  it("lets a token made before the release through, without a question", async () => {
    expect((await run(authenticate, oldToken())).next).toHaveBeenCalledWith();
    expect(sessionFindUnique).not.toHaveBeenCalled();
  });
});

describe("spec 053 §3 — optional authentication", () => {
  beforeEach(() => {
    row = {
      id: "user-1",
      email: "buyer@example.com",
      role: USER_ROLES.USER,
      tokenVersion: 0,
      isActive: true,
    };
    clearAuthUserCache();
  });

  it("continues as a guest when there is no Authorization header", async () => {
    const { req, next } = await run(optionalAuthenticate);
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeUndefined();
  });

  it("continues as a guest for an expired or invalid JWT", async () => {
    const { next } = await run(optionalAuthenticate, "not-a-jwt");
    expect(next).toHaveBeenCalledWith();
  });

  it("returns TOKEN_REVOKED for a valid JWT whose login was ended", async () => {
    row.tokenVersion = 1;
    const { next } = await run(optionalAuthenticate, tokenFor(0));
    expect(revokedError(next)?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
  });
});

describe("spec 053 §3 — revoking a login", () => {
  beforeEach(() => {
    row = {
      id: "user-1",
      email: "buyer@example.com",
      role: USER_ROLES.USER,
      tokenVersion: 0,
      isActive: true,
    };
    clearAuthUserCache();
    findUnique.mockClear();
  });

  it("raises the version, deletes sessions and makes old access tokens fail", async () => {
    const token = tokenFor(0);
    await revokeUserTokens("user-1");
    expect(row.tokenVersion).toBe(1);
    expect(userUpdate).toHaveBeenCalled();
    expect(sessionDeleteMany).toHaveBeenCalledWith({ where: { userId: "user-1" } });

    const { next } = await run(authenticate, token);
    expect(revokedError(next)?.code).toBe(ERROR_CODES.TOKEN_REVOKED);
  });
});
